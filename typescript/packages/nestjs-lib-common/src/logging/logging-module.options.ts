import {
  ConfigurableModuleBuilder,
  type ConfigurableModuleOptionsFactory,
  type Provider,
} from '@nestjs/common';
import {
  createLogger,
  type CreateLoggerOptions,
  type LogContext,
  type LogResource,
  type Logger,
} from '@stardustsorcery/lib-common';
import {getRequestContext} from '../request-context/request-context.service.js';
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
   * Optional logical service identifier mapped to OpenTelemetry `resource['service.name']`.
   */
  readonly serviceName?: string;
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
   * Whether to expose `LOGGER_TOKEN`, `NestLoggerService`, and `RequestContextService` in the global NestJS DI scope.
   *
   * @default true
   */
  readonly isGlobal?: boolean;
  /** Additional helper providers registered in `LoggingModule`'s DI scope. */
  readonly extraProviders?: Provider[];
}

function resolveLoggerResource(
  serviceName: string | undefined,
  resource: LogResource | undefined,
): LogResource | undefined {
  if (serviceName === undefined) {
    return resource;
  }
  const trimmed = serviceName.trim();
  if (trimmed === '') {
    throw new RangeError('Invalid serviceName: must be a non-empty string.');
  }
  return {
    ...resource,
    'service.name': trimmed,
  };
}

/**
 * Creates a `@stardustsorcery/lib-common` {@link Logger} applying Node.js `process.env` defaults
 * (`NODE_ENV` -> `'local' | 'server'`, `LOG_LEVEL` -> `LogLevel`), optional `serviceName` (`resource['service.name']`),
 * and automatic correlation binding to {@link getRequestContext} (`attributes.requestId` & W3C `trace`).
 */
export function createNestLogger(options?: LoggingOptions): Logger {
  if (options?.logger !== undefined) {
    return options.logger;
  }

  const {
    logger: _logger,
    env,
    serviceName,
    context: userContext,
    resource: rawResource,
    ...loggerOptions
  } = options ?? {};
  const targetEnv = env ?? process.env;

  const level =
    loggerOptions.level ?? resolveLogLevelFromEnv(targetEnv.LOG_LEVEL);
  const preset =
    loggerOptions.preset ?? resolvePresetFromNodeEnv(targetEnv.NODE_ENV);
  const resource = resolveLoggerResource(serviceName, rawResource);

  const context = (): LogContext | undefined => {
    const activeRequestContext = getRequestContext();
    const customContext = userContext?.();
    if (activeRequestContext === undefined) {
      return customContext;
    }

    const ambientAttributes = {requestId: activeRequestContext.requestId};
    const attributes =
      customContext?.attributes !== undefined
        ? {...ambientAttributes, ...customContext.attributes}
        : ambientAttributes;
    const trace = customContext?.trace ?? activeRequestContext.trace;

    return {
      attributes,
      ...(trace !== undefined ? {trace} : {}),
    };
  };

  return createLogger({
    ...loggerOptions,
    level,
    preset,
    ...(resource !== undefined ? {resource} : {}),
    context,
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
