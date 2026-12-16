import {Injectable, Logger as NestLogger, Module} from '@nestjs/common';
import {NestFactory} from '@nestjs/core';
import {Test} from '@nestjs/testing';
import {
  NOOP_LOGGER,
  type LogContext,
  type LogRecord,
  type Logger,
} from '@stardustsorcery/lib-common';
import {AsyncLocalStorage} from 'node:async_hooks';
import {afterEach, describe, expect, it} from 'vitest';
import {
  InjectLogger,
  LOGGER_TOKEN,
  LoggingModule,
  NestLoggerService,
  createNestLogger,
  type LoggingOptions,
  type LoggingOptionsFactory,
} from '../index.js';

@Injectable()
class SampleFeatureService {
  private readonly nestLogger = new NestLogger(SampleFeatureService.name);
  private readonly structuredLogger: Logger;

  constructor(@InjectLogger() logger: Logger) {
    this.structuredLogger = logger.child({
      component: SampleFeatureService.name,
    });
  }

  execute(taskId: string): void {
    this.structuredLogger.info('Executing task', {taskId});
    this.nestLogger.log('Completed task via Nest Logger');
  }
}

@Module({
  providers: [SampleFeatureService],
  exports: [SampleFeatureService],
})
class SampleFeatureModule {}

describe('createNestLogger & LoggingModule', () => {
  afterEach(() => {
    NestLogger.overrideLogger(false);
    NestLogger.detachBuffer();
  });

  it('creates a Logger with Node env defaults while allowing explicit options and pre-built logger override', () => {
    expect(createNestLogger({logger: NOOP_LOGGER})).toBe(NOOP_LOGGER);

    const devLogger = createNestLogger({
      env: {NODE_ENV: 'development', LOG_LEVEL: 'debug'},
    });
    expect(devLogger.level).toBe('debug');

    // Explicit level overrides invalid env.LOG_LEVEL without throwing
    const overriddenLogger = createNestLogger({
      level: 'warn',
      preset: 'server',
      env: {LOG_LEVEL: 'not-a-valid-level'},
    });
    expect(overriddenLogger.level).toBe('warn');

    expect(() =>
      LoggingModule.forRoot({
        env: {LOG_LEVEL: 'invalid-level'},
      }),
    ).toThrow(RangeError);
    expect(() =>
      LoggingModule.forRoot({
        level: 'bad' as never,
      }),
    ).toThrow(RangeError);
    expect(() =>
      LoggingModule.forRoot({
        preset: 'bad' as never,
      }),
    ).toThrow(RangeError);
  });

  it('provides LOGGER_TOKEN and NestLoggerService globally in forRoot and propagates AsyncLocalStorage context + buffered logs', async () => {
    const ambientStore = new AsyncLocalStorage<{
      readonly requestId: string;
      readonly traceId: string;
      readonly spanId: string;
    }>();
    const records: LogRecord[] = [];

    @Module({
      imports: [
        LoggingModule.forRoot({
          level: 'debug',
          resource: {'service.name': 'example-api'},
          context: (): LogContext | undefined => {
            const active = ambientStore.getStore();
            if (active === undefined) {
              return undefined;
            }
            return {
              attributes: {requestId: active.requestId},
              trace: {
                traceId: active.traceId,
                spanId: active.spanId,
                traceFlags: 1,
              },
            };
          },
          sink: record => {
            records.push(record);
          },
        }),
        SampleFeatureModule,
      ],
    })
    class TestAppModule {}

    const contextOptions = {
      bufferLogs: true,
    } as unknown as Parameters<typeof NestFactory.createApplicationContext>[1];
    const app = await NestFactory.createApplicationContext(
      TestAppModule,
      contextOptions,
    );

    const bootstrapLogger = new NestLogger('Bootstrap');
    bootstrapLogger.log('Buffered before DI logger attachment');

    const nestLoggerService = app.get(NestLoggerService);
    const rootLogger = app.get<Logger>(LOGGER_TOKEN);
    expect(nestLoggerService.logger).toBe(rootLogger);

    // Buffered NestFactory + custom logs must not have flushed before useLogger()
    expect(records).toHaveLength(0);

    app.useLogger(nestLoggerService);

    try {
      expect(records).toContainEqual(
        expect.objectContaining({
          level: 'info',
          message: 'Buffered before DI logger attachment',
          attributes: {context: 'Bootstrap'},
          resource: {'service.name': 'example-api'},
        }),
      );

      const feature = app.get(SampleFeatureService);
      ambientStore.run(
        {
          requestId: 'req-als-101',
          traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
          spanId: '00f067aa0ba902b7',
        },
        () => {
          feature.execute('task-99');
        },
      );

      expect(records).toContainEqual(
        expect.objectContaining({
          level: 'info',
          message: 'Executing task',
          attributes: {
            requestId: 'req-als-101',
            component: 'SampleFeatureService',
            taskId: 'task-99',
          },
          traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
          spanId: '00f067aa0ba902b7',
          traceFlags: 1,
        }),
      );

      expect(records).toContainEqual(
        expect.objectContaining({
          level: 'info',
          message: 'Completed task via Nest Logger',
          attributes: {
            requestId: 'req-als-101',
            context: 'SampleFeatureService',
          },
          traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
          spanId: '00f067aa0ba902b7',
          traceFlags: 1,
        }),
      );
    } finally {
      app.useLogger(false);
      await app.close();
    }
  });

  it('supports forRootAsync (useFactory, useClass, useExisting) and enforces single async strategy', async () => {
    expect(() => LoggingModule.forRootAsync({})).toThrow(
      'LoggingModule.forRootAsync requires exactly one of "useFactory", "useClass", or "useExisting".',
    );

    const CONFIG_TOKEN = Symbol('CONFIG_TOKEN');

    @Module({
      providers: [{provide: CONFIG_TOKEN, useValue: 'warn'}],
      exports: [CONFIG_TOKEN],
    })
    class ConfigModule {}

    const factoryModule = await Test.createTestingModule({
      imports: [
        LoggingModule.forRootAsync({
          imports: [ConfigModule],
          inject: [CONFIG_TOKEN],
          useFactory: (level: 'warn'): LoggingOptions => ({
            level,
            sink: () => {
              // noop
            },
          }),
        }),
      ],
    }).compile();
    expect(factoryModule.get<Logger>(LOGGER_TOKEN).level).toBe('warn');

    const classRecords: LogRecord[] = [];
    @Injectable()
    class TestLoggingOptionsFactory implements LoggingOptionsFactory {
      createLoggingOptions(): LoggingOptions {
        return {
          level: 'error',
          sink: record => {
            classRecords.push(record);
          },
        };
      }
    }

    const useClassModule = await Test.createTestingModule({
      imports: [
        LoggingModule.forRootAsync({
          isGlobal: false,
          useClass: TestLoggingOptionsFactory,
        }),
      ],
    }).compile();
    const classLoggerService = useClassModule.get(NestLoggerService);
    classLoggerService.warn('Filtered out');
    classLoggerService.error('Recorded error', undefined, 'ClassFactoryTest');
    expect(classRecords).toHaveLength(1);
    expect(classRecords[0]).toMatchObject({
      level: 'error',
      message: 'Recorded error',
      attributes: {context: 'ClassFactoryTest'},
    });

    @Module({
      providers: [TestLoggingOptionsFactory],
      exports: [TestLoggingOptionsFactory],
    })
    class ExistingFactoryHostModule {}

    const useExistingModule = await Test.createTestingModule({
      imports: [
        LoggingModule.forRootAsync({
          imports: [ExistingFactoryHostModule],
          useExisting: TestLoggingOptionsFactory,
        }),
      ],
    }).compile();
    expect(useExistingModule.get<Logger>(LOGGER_TOKEN).level).toBe('error');

    expect(() =>
      LoggingModule.forRootAsync({
        useFactory: () => ({}),
        useClass: TestLoggingOptionsFactory,
      }),
    ).toThrow(
      'LoggingModule.forRootAsync requires exactly one of "useFactory", "useClass", or "useExisting".',
    );
  });
});
