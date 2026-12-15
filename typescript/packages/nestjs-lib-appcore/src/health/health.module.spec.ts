import {
  Controller,
  Get,
  Injectable,
  Module,
  type LoggerService,
} from '@nestjs/common';
import {HttpAdapterHost} from '@nestjs/core';
import {HealthIndicatorService} from '@nestjs/terminus';
import {Test} from '@nestjs/testing';
import request from 'supertest';
import {describe, expect, it} from 'vitest';
import type {
  HealthModuleOptions,
  HealthOptions,
  HealthOptionsFactory,
} from './health-module.options.js';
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
  it('mounts /livez, /readyz, and /startupz at root ignoring setGlobalPrefix, handles HEAD, and reflects HealthStateService changes', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        HealthModule.forRoot({
          logger: false,
          isGlobal: true,
          initialStartup: 'down',
        }),
      ],
      controllers: [SampleRestController],
    }).compile();

    const app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();

    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    const healthState = app.get(HealthStateService);

    try {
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
      await request(httpServer).head('/livez').expect(200);

      await request(httpServer).get('/startupz').expect(503);
      healthState.setStartupUp({bootMs: 42});
      const startupUpRes = await request(httpServer)
        .get('/startupz')
        .expect(200);
      expect(startupUpRes.body).toMatchObject({
        status: 'ok',
        info: {startup: {status: 'up', bootMs: 42}},
      });

      await request(httpServer).get('/readyz').expect(200);
      healthState.setReadinessDown('draining-traffic');
      const readyDownRes = await request(httpServer).get('/readyz').expect(503);
      expect(readyDownRes.body).toMatchObject({
        status: 'error',
        error: {readiness: {status: 'down', message: 'draining-traffic'}},
      });
      await request(httpServer).get('/livez').expect(200);

      healthState.setReadinessUp();
      await request(httpServer).get('/readyz').expect(200);

      healthState.setLivenessDown({reason: 'fatal-deadlock'});
      const liveDownRes = await request(httpServer).get('/livez').expect(503);
      expect(liveDownRes.body).toMatchObject({
        status: 'error',
        error: {liveness: {status: 'down', reason: 'fatal-deadlock'}},
      });
    } finally {
      await app.close();
    }
  });

  it('flips /readyz immediately to 503 (shutting_down) during OS-signal drain while keeping /livez 200 OK, and skips drain sleep on app.close()', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        HealthModule.forRoot({
          isGlobal: true,
          gracefulShutdownTimeoutMs: 120,
          logger: false,
        }),
      ],
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    const healthModule = app.get(HealthModule);
    const healthState = app.get(HealthStateService);

    try {
      const drainStartedAt = Date.now();
      const drainPromise = healthModule.beforeApplicationShutdown('SIGINT');

      expect(healthState.isShuttingDown()).toBe(true);
      expect(healthState.isReadinessUp()).toBe(false);
      expect(healthState.isLivenessUp()).toBe(true);

      const readyDuringDrain = await request(httpServer)
        .get('/readyz')
        .expect(503);
      expect(readyDuringDrain.body).toEqual({
        status: 'shutting_down',
        info: {readiness: {status: 'up'}},
        error: {},
        details: {readiness: {status: 'up'}},
      });

      const liveDuringDrain = await request(httpServer)
        .get('/livez')
        .expect(200);
      expect(liveDuringDrain.body).toEqual({
        status: 'ok',
        info: {liveness: {status: 'up'}},
        error: {},
        details: {liveness: {status: 'up'}},
      });
      await request(httpServer).get('/startupz').expect(200);

      await drainPromise;
      expect(Date.now() - drainStartedAt).toBeGreaterThanOrEqual(90);

      healthState.setLivenessDown('process-wedged');
      const liveDownDuringShutdown = await request(httpServer)
        .get('/livez')
        .expect(503);
      expect(liveDownDuringShutdown.body).toMatchObject({
        status: 'error',
        error: {liveness: {status: 'down', message: 'process-wedged'}},
      });
    } finally {
      await app.close();
    }

    const fastCloseModule = await Test.createTestingModule({
      imports: [
        HealthModule.forRoot({gracefulShutdownTimeoutMs: 5000, logger: false}),
      ],
    }).compile();
    const fastCloseApp = fastCloseModule.createNestApplication();
    await fastCloseApp.init();
    const closeStart = Date.now();
    await fastCloseApp.close();
    expect(Date.now() - closeStart).toBeLessThan(1000);
  });

  it('supports forRootAsync without duplicate imports, startupPath=false, and logs unexpected indicator errors while masking 503 output', async () => {
    let shouldThrowUnexpected = false;
    let importedModuleInitCount = 0;
    const errorLogs: string[] = [];

    const customLogger: LoggerService = {
      log: () => undefined,
      error: (_message: unknown, stack?: unknown) => {
        errorLogs.push(String(stack ?? _message));
      },
      warn: () => undefined,
    };

    @Injectable()
    class SharedInitTracker {
      constructor() {
        importedModuleInitCount += 1;
      }
    }

    @Module({
      providers: [SharedInitTracker, FakeDatabaseIndicator],
      exports: [SharedInitTracker, FakeDatabaseIndicator],
    })
    class IndicatorsDependencyModule {}

    @Injectable()
    class AsyncHealthConfigFactory implements HealthOptionsFactory {
      createHealthOptions(): HealthOptions {
        return {
          livenessPath: 'healthz//live/',
          readinessPath: '/healthz/ready',
          startupPath: false,
          initialReadiness: 'down',
          logger: customLogger,
          readinessIndicators: {
            useFactory: (db: FakeDatabaseIndicator) => [
              () => db.check(),
              () => {
                if (shouldThrowUnexpected) {
                  throw new Error(
                    'Raw socket crash: postgres://admin:super-secret@db',
                  );
                }
                return Promise.resolve({worker: {status: 'up' as const}});
              },
            ],
            inject: [FakeDatabaseIndicator],
          },
        };
      }
    }

    const moduleRef = await Test.createTestingModule({
      imports: [
        HealthModule.forRootAsync({
          isGlobal: true,
          imports: [IndicatorsDependencyModule],
          useClass: AsyncHealthConfigFactory,
        }),
      ],
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    const healthState = app.get(HealthStateService);
    const dbIndicator = app.get(FakeDatabaseIndicator);

    try {
      expect(importedModuleInitCount).toBe(1);
      await request(httpServer).get('/startupz').expect(404);
      await request(httpServer).get('/healthz/ready').expect(503);

      healthState.setReadinessUp();
      const readyOk = await request(httpServer)
        .get('/healthz/ready')
        .expect(200);
      expect(readyOk.body).toMatchObject({
        status: 'ok',
        info: {
          readiness: {status: 'up'},
          database: {status: 'up', pool: 'primary'},
          worker: {status: 'up'},
        },
      });

      dbIndicator.connected = false;
      await request(httpServer).get('/healthz/ready').expect(503);

      dbIndicator.connected = true;
      errorLogs.length = 0;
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
      expect(JSON.stringify(unexpectedFail.body)).not.toContain('super-secret');
      expect(
        errorLogs.some(entry =>
          entry.includes('Raw socket crash: postgres://admin:super-secret@db'),
        ),
      ).toBe(true);
    } finally {
      await app.close();
    }
  });

  it.each<[HealthModuleOptions, string | RegExp]>([
    [{gracefulShutdownTimeoutMs: -1}, /gracefulShutdownTimeoutMs/],
    [
      {livenessPath: '/healthz', readinessPath: 'healthz/'},
      'HealthModule livenessPath and readinessPath must be distinct, but both resolved to "/healthz".',
    ],
    [
      {
        livenessPath: '/livez',
        readinessPath: '/readyz',
        startupPath: '/readyz/',
      },
      'HealthModule readinessPath and startupPath must be distinct, but both resolved to "/readyz".',
    ],
    [{livenessPath: '/'}, /cannot be mounted at root/],
    [{livenessPath: '/health/:id'}, /must be a static URL path/],
  ])(
    'validates HealthModule.forRoot options eagerly (%o)',
    (badOptions, expected) => {
      expect(() => HealthModule.forRoot(badOptions)).toThrow(expected);
    },
  );

  it('skips HTTP route mounting in standalone ApplicationContext and rejects invalid async options or non-Express adapters', async () => {
    expect(() => HealthModule.forRootAsync({})).toThrow(
      'HealthModule.forRootAsync requires exactly one of "useFactory", "useClass", or "useExisting".',
    );

    const standaloneModule = await Test.createTestingModule({
      imports: [HealthModule.forRoot({logger: false})],
    }).compile();
    await expect(standaloneModule.init()).resolves.toBeDefined();
    await standaloneModule.close();

    const nonExpressModule = await Test.createTestingModule({
      imports: [HealthModule.forRoot({logger: false})],
    })
      .overrideProvider(HttpAdapterHost)
      .useValue({httpAdapter: {getType: () => 'fastify'}})
      .compile();
    await expect(nonExpressModule.init()).rejects.toThrow(
      'HealthModule requires the Express HTTP adapter, but received "fastify".',
    );
  });
});
