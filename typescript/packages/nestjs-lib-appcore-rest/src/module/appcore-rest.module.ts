import {Module, type DynamicModule} from '@nestjs/common';
import {APP_FILTER} from '@nestjs/core';
import {ProblemDetailsExceptionFilter} from '../problem-details/problem-details.filter.js';
import {
  AppCoreRestConfigurableModuleClass,
  normalizeAppCoreRestOptions,
  type AppCoreRestModuleAsyncOptions,
  type AppCoreRestModuleOptions,
} from './appcore-rest-module.options.js';

function assertSingleAsyncOption(
  asyncOptions: AppCoreRestModuleAsyncOptions,
): void {
  const configured = [
    asyncOptions.useFactory !== undefined,
    asyncOptions.useClass !== undefined,
    asyncOptions.useExisting !== undefined,
  ].filter(Boolean).length;

  if (configured !== 1) {
    throw new Error(
      'AppCoreRestModule.forRootAsync requires exactly one of "useFactory", "useClass", or "useExisting".',
    );
  }
}

/**
 * Dynamic NestJS module registering {@link ProblemDetailsExceptionFilter} globally via `APP_FILTER`
 * to emit RFC 9457 `application/problem+json` error responses across REST controllers while
 * isolating non-REST routes (`/trpc`, `/livez`, `/readyz`, `/startupz`) and `@nestjs/terminus` health checks.
 */
@Module({
  providers: [
    ProblemDetailsExceptionFilter,
    {
      provide: APP_FILTER,
      useExisting: ProblemDetailsExceptionFilter,
    },
  ],
  exports: [ProblemDetailsExceptionFilter],
})
export class AppCoreRestModule extends AppCoreRestConfigurableModuleClass {
  static override forRoot(
    options: AppCoreRestModuleOptions = {},
  ): DynamicModule {
    normalizeAppCoreRestOptions(options);
    return super.forRoot(options);
  }

  static override forRootAsync(
    asyncOptions: AppCoreRestModuleAsyncOptions,
  ): DynamicModule {
    assertSingleAsyncOption(asyncOptions);
    return super.forRootAsync(asyncOptions);
  }
}
