import {Module, type DynamicModule} from '@nestjs/common';
import type {Logger} from '@stardustsorcery/lib-common';
import {assertSingleAsyncOption} from '../module/index.js';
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
    assertSingleAsyncOption('LoggingModule.forRootAsync', asyncOptions);
    return super.forRootAsync(asyncOptions);
  }
}
