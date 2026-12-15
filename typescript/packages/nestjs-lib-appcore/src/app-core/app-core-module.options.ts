import {
  ConfigurableModuleBuilder,
  type ConfigurableModuleOptionsFactory,
  type ModuleMetadata,
  type Provider,
} from '@nestjs/common';
import type {HealthOptions} from '../health/health-module.options.js';
import {filterExportableImports} from '../internal/module-utils.js';
import type {AppCoreLoggerOptions} from '../logging/app-core.logger.js';
import type {RequestContextOptions} from '../request-context/request-context-module.options.js';

/**
 * Injection token for {@link AppCoreOptions} in {@link AppCoreModule}.
 */
export const APP_CORE_MODULE_OPTIONS = Symbol('APP_CORE_MODULE_OPTIONS');

/**
 * Runtime options combining request correlation context, Kubernetes health probes, and structured logging.
 */
export interface AppCoreOptions {
  /**
   * Request correlation context (`AsyncLocalStorage` + `X-Request-Id` validation/echoing) options,
   * or `false` to disable automatic HTTP request context mounting.
   */
  readonly requestContext?: RequestContextOptions | false;
  /**
   * Kubernetes health probes (`/livez`, `/readyz`, `/startupz`) and graceful shutdown drain options,
   * or `false` to disable HTTP probe route mounting.
   */
  readonly health?: HealthOptions | false;
  /**
   * Options applied to the DI-managed {@link AppCoreLogger} instance.
   */
  readonly logger?: AppCoreLoggerOptions;
}

export interface AppCoreModuleExtras {
  /**
   * Whether to expose `RequestContextService`, `HealthStateService`, Terminus providers, and `AppCoreLogger`
   * in the global NestJS DI scope.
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
