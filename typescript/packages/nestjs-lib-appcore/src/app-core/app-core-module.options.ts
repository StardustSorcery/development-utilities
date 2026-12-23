import {
  ConfigurableModuleBuilder,
  type ConfigurableModuleOptionsFactory,
  type INestApplication,
  type ModuleMetadata,
  type Provider,
} from '@nestjs/common';
import type {LoggingOptions} from '@stardustsorcery/nestjs-lib-common';
import type {HealthOptions} from '../health/health-module.options.js';
import {filterExportableImports} from '../internal/module-utils.js';
import type {RequestContextOptions} from '../request-context/request-context-module.options.js';

/**
 * Injection token for {@link AppCoreOptions} in {@link AppCoreModule}.
 */
export const APP_CORE_MODULE_OPTIONS = Symbol.for(
  '@stardustsorcery/nestjs-lib-appcore/APP_CORE_MODULE_OPTIONS',
);

export type AppCoreGlobalPrefixOptions = NonNullable<
  Parameters<INestApplication['setGlobalPrefix']>[1]
>;

export type AppCoreVersioningOptions = NonNullable<
  Parameters<INestApplication['enableVersioning']>[0]
>;

export type AppCoreBeforeInitHook = (
  app: INestApplication,
) => void | Promise<void>;

/**
 * Unified application-layer runtime options for {@link AppCoreModule}.
 */
export interface AppCoreOptions {
  /**
   * Logical service identifier propagated to OpenTelemetry `resource['service.name']` in {@link LoggingModule}.
   */
  readonly serviceName?: string;
  /**
   * Global HTTP route prefix applied automatically by `configureNestApp` / `createNestApp` / `startNestApp` / `createNestTestApp`
   * before `app.init()` (e.g. `'api'`). Ignored in `{ http: false }` headless mode.
   */
  readonly globalPrefix?: string;
  /**
   * Optional NestJS `GlobalPrefixOptions` forwarded alongside {@link globalPrefix} to `app.setGlobalPrefix(...)`.
   */
  readonly globalPrefixOptions?: AppCoreGlobalPrefixOptions;
  /**
   * Optional NestJS API versioning configuration forwarded to `app.enableVersioning(...)` before `app.init()`.
   */
  readonly versioning?: AppCoreVersioningOptions;
  /**
   * Pre-`app.init()` HTTP application hook invoked after `setGlobalPrefix` and `enableVersioning`
   * (e.g. `app => { setupSwagger(app, { title: 'My API' }); }`). Ignored in `{ http: false }` headless mode.
   */
  readonly beforeInit?: AppCoreBeforeInitHook;
  /**
   * OpenTelemetry structured logging configuration forwarded to `@stardustsorcery/nestjs-lib-common`'s `LoggingModule`,
   * or `false` to silence log emission while keeping `LOGGER_TOKEN` / `NestLoggerService` / `RequestContextService` injectable.
   */
  readonly logging?: LoggingOptions | false;
  /**
   * HTTP `X-Request-Id` & W3C `traceparent` ingress correlation options,
   * or `false` to disable automatic HTTP request context mounting.
   */
  readonly requestContext?: RequestContextOptions | false;
  /**
   * Kubernetes health probes (`/livez`, `/readyz`, `/startupz`) and graceful shutdown drain options,
   * or `false` to disable health probe route mounting and drain hooks.
   */
  readonly health?: HealthOptions | false;
}

export interface AppCoreModuleExtras {
  /**
   * Whether to expose `LOGGER_TOKEN`, `NestLoggerService`, `RequestContextService`, `HealthStateService`,
   * `AppLifecycleService`, and Terminus providers in the global NestJS DI scope.
   *
   * @default true
   */
  readonly isGlobal?: boolean;
  /** Additional NestJS modules imported into `AppCoreModule`'s DI scope. */
  readonly imports?: ModuleMetadata['imports'];
  /** Additional helper providers registered in `AppCoreModule`'s DI scope. */
  readonly extraProviders?: Provider[];
}

export const {
  ConfigurableModuleClass: AppCoreOptionsHostConfigurableModuleClass,
  OPTIONS_TYPE: APP_CORE_OPTIONS_TYPE,
  ASYNC_OPTIONS_TYPE: APP_CORE_ASYNC_OPTIONS_TYPE,
} = new ConfigurableModuleBuilder<AppCoreOptions>({
  optionsInjectionToken: APP_CORE_MODULE_OPTIONS,
})
  .setClassMethodName('forRoot')
  .setFactoryMethodName('createAppCoreOptions')
  .setExtras<AppCoreModuleExtras>({isGlobal: true}, (definition, extras) => {
    const mergedImports = [
      ...(definition.imports ?? []),
      ...(extras.imports ?? []),
    ];
    return {
      ...definition,
      imports: mergedImports,
      providers: [
        ...(definition.providers ?? []),
        ...(extras.extraProviders ?? []),
      ],
      exports: [
        APP_CORE_MODULE_OPTIONS,
        ...filterExportableImports(mergedImports),
      ],
    };
  })
  .build();

export type AppCoreModuleOptions = typeof APP_CORE_OPTIONS_TYPE;
export type AppCoreModuleAsyncOptions = typeof APP_CORE_ASYNC_OPTIONS_TYPE;
export type AppCoreOptionsFactory = ConfigurableModuleOptionsFactory<
  AppCoreOptions,
  'createAppCoreOptions'
>;
