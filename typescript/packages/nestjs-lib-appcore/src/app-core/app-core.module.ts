import {Module, type DynamicModule} from '@nestjs/common';
import {noopSink} from '@stardustsorcery/lib-common';
import {
  LoggingModule,
  type LoggingOptions,
} from '@stardustsorcery/nestjs-lib-common';
import {HealthModule} from '../health/health.module.js';
import {assertSingleAsyncOption} from '../internal/module-utils.js';
import {RequestContextModule} from '../request-context/request-context.module.js';
import {
  APP_CORE_MODULE_OPTIONS,
  AppCoreOptionsHostConfigurableModuleClass,
  type AppCoreModuleAsyncOptions,
  type AppCoreModuleOptions,
  type AppCoreOptions,
} from './app-core-module.options.js';
import {AppLifecycleService} from './app-lifecycle.service.js';

@Module({})
class AppCoreOptionsHostModule extends AppCoreOptionsHostConfigurableModuleClass {}

function resolveLoggingOptions(options: AppCoreOptions): LoggingOptions {
  if (options.logging === false) {
    return {
      level: 'silent',
      sink: noopSink,
      ...(options.serviceName !== undefined
        ? {serviceName: options.serviceName}
        : {}),
    };
  }

  return {
    ...(options.serviceName !== undefined
      ? {serviceName: options.serviceName}
      : {}),
    ...(options.logging ?? {}),
  };
}

/**
 * Single unified Application-Layer NestJS kernel module composing:
 * - `@stardustsorcery/nestjs-lib-common`'s correlation-bound OpenTelemetry {@link LoggingModule},
 * - HTTP `X-Request-Id` / W3C `traceparent` ingress {@link RequestContextModule} (auto-skipped in headless mode),
 * - Kubernetes `/livez`, `/readyz`, `/startupz` & `SIGTERM` drain {@link HealthModule} (drain-only in headless mode),
 * - programmatic graceful shutdown {@link AppLifecycleService}, and
 * - pre-`init()` declarative bootstrap configuration (`globalPrefix`, `versioning`, `beforeInit`).
 */
@Module({})
export class AppCoreModule {
  static forRoot(options: AppCoreModuleOptions = {}): DynamicModule {
    const isGlobal = options.isGlobal ?? true;
    const optionsHostModule = AppCoreOptionsHostModule.forRoot(options);

    const loggingModule = LoggingModule.forRoot({
      isGlobal,
      ...resolveLoggingOptions(options),
    });

    const requestContextModule = RequestContextModule.forRoot({
      isGlobal,
      ...(options.requestContext === false
        ? {enabled: false}
        : (options.requestContext ?? {})),
    });

    const healthModule = HealthModule.forRoot({
      isGlobal,
      ...(options.imports !== undefined ? {imports: options.imports} : {}),
      ...(options.extraProviders !== undefined
        ? {extraProviders: options.extraProviders}
        : {}),
      ...(options.health === false ? {enabled: false} : (options.health ?? {})),
    });

    return {
      module: AppCoreModule,
      ...(isGlobal ? {global: true} : {}),
      imports: [
        optionsHostModule,
        loggingModule,
        requestContextModule,
        healthModule,
      ],
      providers: [AppLifecycleService],
      exports: [
        optionsHostModule,
        loggingModule,
        requestContextModule,
        healthModule,
        AppLifecycleService,
      ],
    };
  }

  static forRootAsync(asyncOptions: AppCoreModuleAsyncOptions): DynamicModule {
    assertSingleAsyncOption(AppCoreModule.name, asyncOptions);

    const isGlobal = asyncOptions.isGlobal ?? true;
    const optionsHostModule =
      AppCoreOptionsHostModule.forRootAsync(asyncOptions);

    const loggingModule = LoggingModule.forRootAsync({
      isGlobal,
      imports: [optionsHostModule],
      inject: [APP_CORE_MODULE_OPTIONS],
      useFactory: (resolved: AppCoreOptions) => resolveLoggingOptions(resolved),
    });

    const requestContextModule = RequestContextModule.forRootAsync({
      isGlobal,
      imports: [optionsHostModule],
      inject: [APP_CORE_MODULE_OPTIONS],
      useFactory: (resolved: AppCoreOptions) =>
        resolved.requestContext === false
          ? {enabled: false}
          : (resolved.requestContext ?? {}),
    });

    const healthModule = HealthModule.forRootAsync({
      isGlobal,
      imports: [optionsHostModule],
      inject: [APP_CORE_MODULE_OPTIONS],
      useFactory: (resolved: AppCoreOptions) =>
        resolved.health === false ? {enabled: false} : (resolved.health ?? {}),
    });

    return {
      module: AppCoreModule,
      ...(isGlobal ? {global: true} : {}),
      imports: [
        optionsHostModule,
        loggingModule,
        requestContextModule,
        healthModule,
      ],
      providers: [AppLifecycleService],
      exports: [
        optionsHostModule,
        loggingModule,
        requestContextModule,
        healthModule,
        AppLifecycleService,
      ],
    };
  }
}
