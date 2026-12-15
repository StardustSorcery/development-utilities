import {Controller, Get, Logger} from '@nestjs/common';
import {Test} from '@nestjs/testing';
import request from 'supertest';
import {describe, expect, it} from 'vitest';
import {HealthStateService} from '../health/index.js';
import {AppCoreLogger} from '../logging/index.js';
import {RequestContextService} from '../request-context/index.js';
import {captureConsoleLog} from '../test-utils.test.js';
import {AppCoreModule} from './index.js';

@Controller('ping')
class PingController {
  private readonly logger = new Logger(PingController.name);

  constructor(
    private readonly requestContext: RequestContextService,
    private readonly healthState: HealthStateService,
  ) {}

  @Get()
  ping() {
    this.logger.log('Ping executed');
    return {
      requestId: this.requestContext.getRequestId(),
      ready: this.healthState.isReadinessUp(),
    };
  }
}

describe('AppCoreModule', () => {
  it('composes RequestContextModule, HealthModule, and AppCoreLogger in forRootAsync while invoking useFactory only once', async () => {
    const captured = captureConsoleLog();
    let factoryCallCount = 0;

    const moduleRef = await Test.createTestingModule({
      imports: [
        AppCoreModule.forRootAsync({
          useFactory: () => {
            factoryCallCount += 1;
            return {
              health: {logger: false},
              logger: {json: true, forceConsole: true},
            };
          },
        }),
      ],
      controllers: [PingController],
    }).compile();

    const app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useLogger(app.get(AppCoreLogger));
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

      captured.clear();
      const pingRes = await request(httpServer)
        .get('/api/ping')
        .set('x-request-id', 'appcore-e2e-42')
        .expect(200);
      expect(pingRes.headers['x-request-id']).toBe('appcore-e2e-42');
      expect(pingRes.body).toEqual({
        requestId: 'appcore-e2e-42',
        ready: true,
      });

      const logEntries = captured.lines.map(
        line => JSON.parse(line) as Record<string, unknown>,
      );
      expect(logEntries).toContainEqual(
        expect.objectContaining({
          context: 'PingController',
          message: 'Ping executed',
          requestId: 'appcore-e2e-42',
        }),
      );
    } finally {
      captured.restore();
      app.useLogger(false);
      await app.close();
    }
  });

  it('supports disabling health or requestContext individually in AppCoreModule.forRoot', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppCoreModule.forRoot({
          requestContext: false,
          health: false,
        }),
      ],
      controllers: [PingController],
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    try {
      await request(httpServer).get('/livez').expect(404);
      const pingRes = await request(httpServer).get('/ping').expect(200);
      expect(pingRes.headers['x-request-id']).toBeUndefined();
      expect(pingRes.body).toEqual({ready: true});
    } finally {
      await app.close();
    }
  });
});
