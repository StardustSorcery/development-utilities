import {Module, type DynamicModule} from '@nestjs/common';
import {HealthModule} from '../health/health.module.js';
import {assertSingleAsyncOption} from '../internal/module-utils.js';
import {
  APP_CORE_LOGGER_OPTIONS,
  AppCoreLogger,
} from '../logging/app-core.logger.js';
import {RequestContextModule} from '../request-context/request-context.module.js';
import {
  APP_CORE_MODULE_OPTIONS,
  AppCoreOptionsHostConfigurableModuleClass,
  type AppCoreModuleAsyncOptions,
  type AppCoreModuleOptions,
  type AppCoreOptions,
} from './app-core-module.options.js';

@Module({})
class AppCoreOptionsHostModule extends AppCoreOptionsHostConfigurableModuleClass {}

/**
 * Umbrella NestJS application foundation module composing {@link RequestContextModule},
 * {@link HealthModule}, and {@link AppCoreLogger} in a single registration.
 */
@Module({})
export class AppCoreModule {
  static forRoot(options: AppCoreModuleOptions = {}): DynamicModule {
    const isGlobal = options.isGlobal ?? true;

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
      imports: [requestContextModule, healthModule],
      providers: [
        {
          provide: APP_CORE_LOGGER_OPTIONS,
          useValue: options.logger ?? {},
        },
        AppCoreLogger,
      ],
      exports: [requestContextModule, healthModule, AppCoreLogger],
    };
  }

  static forRootAsync(asyncOptions: AppCoreModuleAsyncOptions): DynamicModule {
    assertSingleAsyncOption(AppCoreModule.name, asyncOptions);

    const isGlobal = asyncOptions.isGlobal ?? true;
    const optionsHostModule =
      AppCoreOptionsHostModule.forRootAsync(asyncOptions);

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
      imports: [optionsHostModule, requestContextModule, healthModule],
      providers: [
        {
          provide: APP_CORE_LOGGER_OPTIONS,
          inject: [APP_CORE_MODULE_OPTIONS],
          useFactory: (resolved: AppCoreOptions) => resolved.logger ?? {},
        },
        AppCoreLogger,
      ],
      exports: [requestContextModule, healthModule, AppCoreLogger],
    };
  }
}
