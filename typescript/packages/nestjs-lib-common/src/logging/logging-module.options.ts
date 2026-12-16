import {
  ConfigurableModuleBuilder,
  type ConfigurableModuleOptionsFactory,
  type Provider,
} from '@nestjs/common';
import {
  createLogger,
  type CreateLoggerOptions,
  type Logger,
} from '@stardustsorcery/lib-common';
import {
  resolveLogLevelFromEnv,
  resolvePresetFromNodeEnv,
  type ProcessEnvLike,
} from './env.js';

/**
 * Injection token for {@link LoggingOptions} in {@link LoggingModule}.
 */
export const LOGGING_MODULE_OPTIONS = Symbol.for(
  '@stardustsorcery/nestjs-lib-common/LOGGING_MODULE_OPTIONS',
);

/**
 * Configuration options for {@link LoggingModule} and {@link createNestLogger}.
 */
export interface LoggingOptions extends CreateLoggerOptions {
  /**
   * Optional pre-built `@stardustsorcery/lib-common` {@link Logger} instance.
   * When provided, `LoggingModule` uses this instance directly instead of calling `createLogger(...)`.
   */
  readonly logger?: Logger;
  /**
   * Environment map used to resolve default `preset` (`NODE_ENV`) and `level` (`LOG_LEVEL`)
   * whenever `options.logger`, `options.preset`, or `options.level` are omitted.
   *
   * @default process.env
   */
  readonly env?: ProcessEnvLike;
}

export interface LoggingModuleExtras {
  /**
   * Whether to expose `LOGGER_TOKEN` and `NestLoggerService` in the global NestJS DI scope.
   *
   * @default true
   */
  readonly isGlobal?: boolean;
  /** Additional helper providers registered in `LoggingModule`'s DI scope. */
  readonly extraProviders?: Provider[];
}

/**
 * Creates a `@stardustsorcery/lib-common` {@link Logger} applying Node.js `process.env` defaults
 * (`NODE_ENV` -> `'local' | 'server'`, `LOG_LEVEL` -> `LogLevel`) for any omitted options.
 */
export function createNestLogger(options?: LoggingOptions): Logger {
  if (options?.logger !== undefined) {
    return options.logger;
  }

  const {logger: _logger, env, ...loggerOptions} = options ?? {};
  const targetEnv = env ?? process.env;

  const level =
    loggerOptions.level ?? resolveLogLevelFromEnv(targetEnv.LOG_LEVEL);
  const preset =
    loggerOptions.preset ?? resolvePresetFromNodeEnv(targetEnv.NODE_ENV);

  return createLogger({
    ...loggerOptions,
    level,
    preset,
  });
}

export const {
  ConfigurableModuleClass: LoggingConfigurableModuleClass,
  OPTIONS_TYPE: LOGGING_OPTIONS_TYPE,
  ASYNC_OPTIONS_TYPE: LOGGING_ASYNC_OPTIONS_TYPE,
} = new ConfigurableModuleBuilder<LoggingOptions>({
  optionsInjectionToken: LOGGING_MODULE_OPTIONS,
})
  .setClassMethodName('forRoot')
  .setFactoryMethodName('createLoggingOptions')
  .setExtras<LoggingModuleExtras>({isGlobal: true}, (definition, extras) => ({
    ...definition,
    ...((extras.isGlobal ?? true) ? {global: true} : {}),
    providers: [
      ...(definition.providers ?? []),
      ...(extras.extraProviders ?? []),
    ],
  }))
  .build();

export type LoggingModuleOptions = typeof LOGGING_OPTIONS_TYPE;
export type LoggingModuleAsyncOptions = typeof LOGGING_ASYNC_OPTIONS_TYPE;
export type LoggingAsyncOptions = LoggingModuleAsyncOptions;
export type LoggingOptionsFactory = ConfigurableModuleOptionsFactory<
  LoggingOptions,
  'createLoggingOptions'
>;
