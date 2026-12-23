import {Module, type DynamicModule} from '@nestjs/common';
import type {Logger} from '@stardustsorcery/lib-common';
import {RequestContextService} from '../request-context/request-context.service.js';
import {
  LOGGING_MODULE_OPTIONS,
  LoggingConfigurableModuleClass,
  createNestLogger,
  type LoggingModuleAsyncOptions,
  type LoggingModuleOptions,
  type LoggingOptions,
} from './logging-module.options.js';
import {LOGGER_TOKEN, NestLoggerService} from './nest-logger.service.js';

function assertSingleAsyncOption(
  asyncOptions: LoggingModuleAsyncOptions,
): void {
  const configured = [
    asyncOptions.useFactory !== undefined,
    asyncOptions.useClass !== undefined,
    asyncOptions.useExisting !== undefined,
  ].filter(Boolean).length;

  if (configured !== 1) {
    throw new Error(
      'LoggingModule.forRootAsync requires exactly one of "useFactory", "useClass", or "useExisting".',
    );
  }
}

/**
 * Transport-agnostic NestJS dynamic module providing `@stardustsorcery/lib-common`'s {@link Logger}
 * (`LOGGER_TOKEN` / `@InjectLogger()`), {@link NestLoggerService}, and {@link RequestContextService}.
 */
@Module({
  providers: [
    {
      provide: LOGGER_TOKEN,
      inject: [{token: LOGGING_MODULE_OPTIONS, optional: true}],
      useFactory: (options?: LoggingOptions): Logger =>
        createNestLogger(options),
    },
    NestLoggerService,
    RequestContextService,
  ],
  exports: [LOGGER_TOKEN, NestLoggerService, RequestContextService],
})
export class LoggingModule extends LoggingConfigurableModuleClass {
  static override forRoot(options: LoggingModuleOptions = {}): DynamicModule {
    createNestLogger(options);
    return super.forRoot(options);
  }

  static override forRootAsync(
    asyncOptions: LoggingModuleAsyncOptions,
  ): DynamicModule {
    assertSingleAsyncOption(asyncOptions);
    return super.forRootAsync(asyncOptions);
  }
}
