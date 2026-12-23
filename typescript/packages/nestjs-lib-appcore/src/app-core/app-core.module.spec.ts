import {Controller, Get, Logger as NestLogger, Module} from '@nestjs/common';
import {Test} from '@nestjs/testing';
import type {LogRecord} from '@stardustsorcery/lib-common';
import {
  InjectLogger,
  NestLoggerService,
  RequestContextService,
} from '@stardustsorcery/nestjs-lib-common';
import type {Logger as OtelLogger} from '@stardustsorcery/lib-common';
import request from 'supertest';
import {afterEach, describe, expect, it} from 'vitest';
import {HealthStateService} from '../health/index.js';
import {AppCoreModule, AppLifecycleService} from './index.js';

@Controller('ping')
class PingController {
  private readonly nestLogger = new NestLogger(PingController.name);

  constructor(
    private readonly requestContext: RequestContextService,
    private readonly healthState: HealthStateService,
    private readonly lifecycle: AppLifecycleService,
    @InjectLogger() private readonly otelLogger: OtelLogger,
  ) {}

  @Get()
  ping() {
    this.nestLogger.log('Ping executed');
    this.otelLogger.info('Structured ping emitted');
    return {
      requestId: this.requestContext.getRequestId(),
      ready: this.healthState.isReadinessUp(),
      shuttingDown: this.lifecycle.isShuttingDown(),
    };
  }
}

describe('AppCoreModule', () => {
  afterEach(() => {
    NestLogger.overrideLogger(false);
    NestLogger.detachBuffer();
  });

  it('composes LoggingModule, RequestContextModule, HealthModule, and AppLifecycleService in forRootAsync while invoking useFactory only once', async () => {
    const records: LogRecord[] = [];
    let factoryCallCount = 0;

    @Module({
      imports: [
        AppCoreModule.forRootAsync({
          useFactory: () => {
            factoryCallCount += 1;
            return {
              serviceName: 'appcore-async-api',
              health: {logger: false},
              logging: {
                sink: record => {
                  records.push(record);
                },
              },
            };
          },
        }),
      ],
      controllers: [PingController],
    })
    class AsyncAppModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [AsyncAppModule],
    }).compile();

    const app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useLogger(app.get(NestLoggerService));
    await app.init();
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    try {
      expect(factoryCallCount).toBe(1);

      const liveRes = await request(httpServer)
        .get('/livez')
        .set('x-request-id', 'probe-req-1')
        .expect(200);
      expect(liveRes.headers['x-request-id']).toBe('probe-req-1');

      await request(httpServer).get('/readyz').expect(200);
      await request(httpServer).get('/startupz').expect(200);

      records.length = 0;
      const pingRes = await request(httpServer)
        .get('/api/ping')
        .set('x-request-id', 'appcore-e2e-42')
        .set(
          'traceparent',
          '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
        )
        .expect(200);
      expect(pingRes.headers['x-request-id']).toBe('appcore-e2e-42');
      expect(pingRes.body).toEqual({
        requestId: 'appcore-e2e-42',
        ready: true,
        shuttingDown: false,
      });

      expect(records).toContainEqual(
        expect.objectContaining({
          level: 'info',
          message: 'Ping executed',
          attributes: {
            context: 'PingController',
            requestId: 'appcore-e2e-42',
          },
          resource: {'service.name': 'appcore-async-api'},
          traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
          spanId: '00f067aa0ba902b7',
          traceFlags: 1,
        }),
      );
      expect(records).toContainEqual(
        expect.objectContaining({
          level: 'info',
          message: 'Structured ping emitted',
          attributes: {
            requestId: 'appcore-e2e-42',
          },
          resource: {'service.name': 'appcore-async-api'},
          traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
        }),
      );
    } finally {
      app.useLogger(false);
      await app.close();
    }
  });

  it('supports disabling health, requestContext, or logging individually in AppCoreModule.forRoot while keeping DI tokens injectable', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppCoreModule.forRoot({
          logging: false,
          requestContext: false,
          health: false,
        }),
      ],
      controllers: [PingController],
    }).compile();

    const app = moduleRef.createNestApplication();
    app.useLogger(false);
    await app.init();
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    try {
      await request(httpServer).get('/livez').expect(404);
      const pingRes = await request(httpServer).get('/ping').expect(200);
      expect(pingRes.headers['x-request-id']).toBeUndefined();
      expect(pingRes.body).toEqual({
        ready: true,
        shuttingDown: false,
      });
    } finally {
      await app.close();
    }
  });
});
