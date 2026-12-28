import {Injectable, Logger as NestLogger, Module} from '@nestjs/common';
import {Test} from '@nestjs/testing';
import {
  NOOP_LOGGER,
  type LogContext,
  type LogRecord,
  type Logger,
} from '@stardustsorcery/lib-common';
import {afterEach, describe, expect, it} from 'vitest';
import {
  InjectLogger,
  LOGGER_TOKEN,
  LoggingModule,
  NestLoggerService,
  RequestContextService,
  createNestLogger,
  runWithRequestContext,
  type LoggingOptions,
  type LoggingOptionsFactory,
} from '../index.js';

@Injectable()
class SampleFeatureService {
  private readonly nestLogger = new NestLogger(SampleFeatureService.name);
  private readonly structuredLogger: Logger;

  constructor(
    @InjectLogger() logger: Logger,
    private readonly requestContext: RequestContextService,
  ) {
    this.structuredLogger = logger.child({
      component: SampleFeatureService.name,
    });
  }

  execute(taskId: string): string | undefined {
    this.structuredLogger.info('Executing task', {taskId});
    this.nestLogger.log('Completed task via Nest Logger');
    return this.requestContext.getRequestId();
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

  it('creates a Logger with Node env defaults, serviceName resource mapping, and pre-built logger override', () => {
    expect(createNestLogger({logger: NOOP_LOGGER})).toBe(NOOP_LOGGER);

    const devLogger = createNestLogger({
      env: {NODE_ENV: 'development', LOG_LEVEL: 'debug'},
    });
    expect(devLogger.level).toBe('debug');

    const records: LogRecord[] = [];
    const namedLogger = createNestLogger({
      serviceName: '  billing-worker  ',
      resource: {'service.version': '2.0.0'},
      sink: r => {
        records.push(r);
      },
    });
    namedLogger.info('Started');
    expect(records[0]?.resource).toEqual({
      'service.name': 'billing-worker',
      'service.version': '2.0.0',
    });

    // Explicit level overrides invalid env.LOG_LEVEL without throwing
    const overriddenLogger = createNestLogger({
      level: 'warn',
      preset: 'server',
      env: {LOG_LEVEL: 'not-a-valid-level'},
    });
    expect(overriddenLogger.level).toBe('warn');

    expect(() =>
      LoggingModule.forRoot({
        serviceName: '   ',
      }),
    ).toThrow(RangeError);
    expect(() =>
      LoggingModule.forRoot({
        env: {LOG_LEVEL: 'invalid-level'},
      }),
    ).toThrow(RangeError);
    const boundForRoot = LoggingModule.forRoot.bind(LoggingModule);
    expect(() => {
      Reflect.apply(boundForRoot, LoggingModule, [{level: 'bad'}]);
    }).toThrow(RangeError);
    expect(() => {
      Reflect.apply(boundForRoot, LoggingModule, [{preset: 'bad'}]);
    }).toThrow(RangeError);
  });

  it('provides LOGGER_TOKEN, NestLoggerService, and RequestContextService globally and auto-binds ambient RequestContext + user context', async () => {
    const records: LogRecord[] = [];

    @Module({
      imports: [
        LoggingModule.forRoot({
          level: 'debug',
          serviceName: 'example-api',
          context: (): LogContext | undefined => ({
            attributes: {region: 'ap-northeast-1'},
          }),
          sink: record => {
            records.push(record);
          },
        }),
        SampleFeatureModule,
      ],
    })
    class TestAppModule {}

    NestLogger.attachBuffer();
    const bootstrapLogger = new NestLogger('Bootstrap');
    bootstrapLogger.log('Buffered before DI logger attachment');

    const moduleRef = await Test.createTestingModule({
      imports: [TestAppModule],
    }).compile();

    const nestLoggerService = moduleRef.get(NestLoggerService);
    const rootLogger = moduleRef.get<Logger>(LOGGER_TOKEN);
    const reqCtxService = moduleRef.get(RequestContextService);
    expect(nestLoggerService.logger).toBe(rootLogger);
    expect(reqCtxService).toBeInstanceOf(RequestContextService);

    expect(records).toHaveLength(0);

    NestLogger.overrideLogger(nestLoggerService);
    NestLogger.flush();

    try {
      expect(records).toContainEqual(
        expect.objectContaining({
          level: 'info',
          message: 'Buffered before DI logger attachment',
          attributes: {region: 'ap-northeast-1', context: 'Bootstrap'},
          resource: {'service.name': 'example-api'},
        }),
      );

      const feature = moduleRef.get(SampleFeatureService);
      const seenReqId = runWithRequestContext(
        {
          requestId: 'req-als-101',
          trace: {
            traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
            spanId: '00f067aa0ba902b7',
            traceFlags: 1,
          },
        },
        () => feature.execute('task-99'),
      );
      expect(seenReqId).toBe('req-als-101');

      expect(records).toContainEqual(
        expect.objectContaining({
          level: 'info',
          message: 'Executing task',
          attributes: {
            requestId: 'req-als-101',
            region: 'ap-northeast-1',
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
            region: 'ap-northeast-1',
            context: 'SampleFeatureService',
          },
          traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
          spanId: '00f067aa0ba902b7',
          traceFlags: 1,
        }),
      );
    } finally {
      NestLogger.overrideLogger(false);
      await moduleRef.close();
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
