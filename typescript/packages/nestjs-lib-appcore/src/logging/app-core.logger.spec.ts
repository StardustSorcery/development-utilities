import {Controller, Get, Logger} from '@nestjs/common';
import {Test} from '@nestjs/testing';
import request from 'supertest';
import {describe, expect, it} from 'vitest';
import {
  RequestContextModule,
  runWithRequestContext,
} from '../request-context/index.js';
import {captureConsoleLog} from '../test-utils.test.js';
import {
  APP_CORE_LOGGER_OPTIONS,
  AppCoreLogger,
  formatErrorForLog,
} from './index.js';

@Controller('log-demo')
class LogDemoController {
  private readonly logger = new Logger(LogDemoController.name);

  @Get()
  handle() {
    this.logger.log('Handled demo request');
    return {ok: true};
  }
}

describe('AppCoreLogger & formatErrorForLog', () => {
  it('enriches JSON and plain-text logs with active requestId while omitting it outside RequestContext', () => {
    const captured = captureConsoleLog();
    try {
      const jsonLogger = new AppCoreLogger({
        context: 'OrderWorker',
        json: true,
        forceConsole: true,
      });

      jsonLogger.log('Booting worker');
      const outsideRecord = JSON.parse(captured.lines[0] ?? '{}') as Record<
        string,
        unknown
      >;
      expect(outsideRecord).toMatchObject({
        level: 'log',
        message: 'Booting worker',
        context: 'OrderWorker',
      });
      expect('requestId' in outsideRecord).toBe(false);

      captured.clear();
      runWithRequestContext({requestId: 'req-json-77'}, () => {
        jsonLogger.log('Processing message');
      });
      const insideRecord = JSON.parse(captured.lines[0] ?? '{}') as Record<
        string,
        unknown
      >;
      expect(insideRecord).toMatchObject({
        level: 'log',
        message: 'Processing message',
        context: 'OrderWorker',
        requestId: 'req-json-77',
      });

      captured.clear();
      const textLogger = new AppCoreLogger({
        json: false,
        colors: false,
        forceConsole: true,
      });
      runWithRequestContext({requestId: 'req-text-88'}, () => {
        textLogger.log('Hello text', 'DemoService');
      });
      expect(captured.lines[0]).toContain(
        '[DemoService requestId=req-text-88]',
      );
    } finally {
      captured.restore();
    }
  });

  it('formats Error chains with cause and integrates with NestJS DI via app.useLogger', async () => {
    const wrapped = new Error('Outer failure', {
      cause: new Error('Inner DB timeout'),
    });
    const formatted = formatErrorForLog(wrapped);
    expect(formatted).toContain('Outer failure');
    expect(formatted).toContain('Caused by:');
    expect(formatted).toContain('Inner DB timeout');
    expect(formatErrorForLog('plain-string-err')).toBe('plain-string-err');

    const captured = captureConsoleLog();
    const moduleRef = await Test.createTestingModule({
      imports: [RequestContextModule.forRoot()],
      controllers: [LogDemoController],
      providers: [
        {
          provide: APP_CORE_LOGGER_OPTIONS,
          useValue: {json: true, forceConsole: true},
        },
        AppCoreLogger,
      ],
    }).compile();

    const app = moduleRef.createNestApplication();
    app.useLogger(app.get(AppCoreLogger));
    await app.init();
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    try {
      captured.clear();
      await request(httpServer)
        .get('/log-demo')
        .set('x-request-id', 'req-nest-di-555')
        .expect(200);

      const records = captured.lines.map(
        line => JSON.parse(line) as Record<string, unknown>,
      );
      expect(records).toContainEqual(
        expect.objectContaining({
          context: 'LogDemoController',
          message: 'Handled demo request',
          requestId: 'req-nest-di-555',
        }),
      );
    } finally {
      captured.restore();
      app.useLogger(false);
      await app.close();
    }
  });
});
