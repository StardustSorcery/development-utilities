import 'reflect-metadata';
import {Controller, Get, Injectable, Module} from '@nestjs/common';
import {HttpAdapterHost} from '@nestjs/core';
import {HealthIndicatorService} from '@nestjs/terminus';
import {Test} from '@nestjs/testing';
import request from 'supertest';
import {HealthStateService} from './health-state.service.js';
import {HealthModule} from './health.module.js';

@Controller('items')
class SampleRestController {
  @Get()
  list() {
    return {items: []};
  }
}

@Injectable()
class FakeDatabaseIndicator {
  connected = true;

  constructor(
    private readonly healthIndicatorService: HealthIndicatorService,
  ) {}

  check() {
    const session = this.healthIndicatorService.check('database');
    return this.connected
      ? session.up({pool: 'primary'})
      : session.down({reason: 'connection-lost'});
  }
}

describe('HealthModule', () => {
  it('mounts /livez and /readyz at root ignoring setGlobalPrefix and dynamically reflects HealthStateService UP/DOWN changes', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [HealthModule.register({logger: false, isGlobal: true})],
      controllers: [SampleRestController],
    }).compile();

    const app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();

    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    const healthState = app.get(HealthStateService);

    try {
      // Regular controller sits under /api/items, whereas probes remain at root /livez and /readyz
      await request(httpServer).get('/api/items').expect(200);
      await request(httpServer).get('/api/livez').expect(404);

      const liveRes = await request(httpServer).get('/livez').expect(200);
      expect(liveRes.headers['cache-control']).toBe('no-store');
      expect(liveRes.body).toEqual({
        status: 'ok',
        info: {liveness: {status: 'up'}},
        error: {},
        details: {liveness: {status: 'up'}},
      });

      const readyRes = await request(httpServer).get('/readyz').expect(200);
      expect(readyRes.body).toEqual({
        status: 'ok',
        info: {readiness: {status: 'up'}},
        error: {},
        details: {readiness: {status: 'up'}},
      });

      // Set readiness DOWN -> /readyz returns 503 while /livez remains 200
      healthState.setReadinessDown('draining-traffic');
      const readyDownRes = await request(httpServer).get('/readyz').expect(503);
      expect(readyDownRes.body).toEqual({
        status: 'error',
        info: {},
        error: {readiness: {status: 'down', message: 'draining-traffic'}},
        details: {readiness: {status: 'down', message: 'draining-traffic'}},
      });
      await request(httpServer).get('/livez').expect(200);

      // Restore readiness UP -> /readyz returns 200 again
      healthState.setReadinessUp();
      await request(httpServer).get('/readyz').expect(200);

      // Set liveness DOWN -> /livez returns 503
      healthState.setLivenessDown({reason: 'fatal-deadlock'});
      const liveDownRes = await request(httpServer).get('/livez').expect(503);
      expect(liveDownRes.body).toEqual({
        status: 'error',
        info: {},
        error: {liveness: {status: 'down', reason: 'fatal-deadlock'}},
        details: {liveness: {status: 'down', reason: 'fatal-deadlock'}},
      });
    } finally {
      await app.close();
    }
  });

  it('supports registerAsync, custom paths, initialReadiness="down", DI indicator factories, and fail-closed 503 on thrown indicator errors', async () => {
    let shouldThrowUnexpected = false;

    @Module({
      imports: [
        HealthModule.registerAsync({
          useFactory: () => ({
            livenessPath: 'healthz/live/',
            readinessPath: '/healthz/ready',
            initialReadiness: 'down',
            logger: false,
            readinessIndicators: {
              useFactory: (db: FakeDatabaseIndicator) => [
                () => db.check(),
                () => {
                  if (shouldThrowUnexpected) {
                    throw new Error('Raw socket crash');
                  }
                  return Promise.resolve({worker: {status: 'up' as const}});
                },
              ],
              inject: [FakeDatabaseIndicator],
            },
          }),
        }),
      ],
      providers: [FakeDatabaseIndicator],
    })
    class AsyncHealthAppModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [AsyncHealthAppModule],
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    const healthState = app.get(HealthStateService);
    const dbIndicator = app.get(FakeDatabaseIndicator);

    try {
      // Booted with initialReadiness: 'down' -> 503 until app finishes warmup
      const initialReady = await request(httpServer)
        .get('/healthz/ready')
        .expect(503);
      expect(initialReady.body).toMatchObject({
        status: 'error',
        error: {readiness: {status: 'down'}},
      });

      // Complete warmup -> 200 with readiness + database + worker all up
      healthState.setReadinessUp();
      const readyOk = await request(httpServer)
        .get('/healthz/ready')
        .expect(200);
      expect(readyOk.body).toEqual({
        status: 'ok',
        info: {
          readiness: {status: 'up'},
          database: {status: 'up', pool: 'primary'},
          worker: {status: 'up'},
        },
        error: {},
        details: {
          readiness: {status: 'up'},
          database: {status: 'up', pool: 'primary'},
          worker: {status: 'up'},
        },
      });

      // Custom DB indicator reports down -> 503
      dbIndicator.connected = false;
      const dbDown = await request(httpServer)
        .get('/healthz/ready')
        .expect(503);
      expect(dbDown.body).toMatchObject({
        status: 'error',
        error: {database: {status: 'down', reason: 'connection-lost'}},
      });

      // Unexpected raw Error in custom indicator -> fail-closed 503 without leaking internal message
      dbIndicator.connected = true;
      shouldThrowUnexpected = true;
      const unexpectedFail = await request(httpServer)
        .get('/healthz/ready')
        .expect(503);
      expect(unexpectedFail.body).toEqual({
        status: 'error',
        info: {},
        error: {
          probe: {status: 'down', message: 'Unexpected health check failure'},
        },
        details: {
          probe: {status: 'down', message: 'Unexpected health check failure'},
        },
      });
    } finally {
      await app.close();
    }
  });

  it('skips HTTP route mounting in standalone ApplicationContext and validates distinct paths / Express adapter', async () => {
    const standaloneModule = await Test.createTestingModule({
      imports: [HealthModule.register({logger: false})],
    }).compile();
    await expect(standaloneModule.init()).resolves.toBeDefined();
    await standaloneModule.close();

    const duplicatePathModule = await Test.createTestingModule({
      imports: [
        HealthModule.register({
          livenessPath: '/healthz',
          readinessPath: 'healthz/',
          logger: false,
        }),
      ],
    }).compile();
    const duplicateApp = duplicatePathModule.createNestApplication();
    await expect(duplicateApp.init()).rejects.toThrow(
      'HealthModule livenessPath and readinessPath must be distinct, but both resolved to "/healthz".',
    );

    const nonExpressModule = await Test.createTestingModule({
      imports: [HealthModule.register({logger: false})],
    })
      .overrideProvider(HttpAdapterHost)
      .useValue({
        httpAdapter: {
          getType: () => 'fastify',
        },
      })
      .compile();
    await expect(nonExpressModule.init()).rejects.toThrow(
      'HealthModule requires the Express HTTP adapter, but received "fastify".',
    );
  });
});
