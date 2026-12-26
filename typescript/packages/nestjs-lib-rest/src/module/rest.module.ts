import {Module, type DynamicModule} from '@nestjs/common';
import {APP_FILTER} from '@nestjs/core';
import {ProblemDetailsExceptionFilter} from '../problem-details/problem-details.filter.js';
import {
  RestConfigurableModuleClass,
  normalizeRestOptions,
  type RestModuleAsyncOptions,
  type RestModuleOptions,
} from './rest-module.options.js';

function assertSingleAsyncOption(asyncOptions: RestModuleAsyncOptions): void {
  const configured = [
    asyncOptions.useFactory !== undefined,
    asyncOptions.useClass !== undefined,
    asyncOptions.useExisting !== undefined,
  ].filter(Boolean).length;

  if (configured !== 1) {
    throw new Error(
      'RestModule.forRootAsync requires exactly one of "useFactory", "useClass", or "useExisting".',
    );
  }
}

/**
 * Composable NestJS REST stack module registering {@link ProblemDetailsExceptionFilter} globally via `APP_FILTER`
 * to emit RFC 9457 `application/problem+json` error responses across HTTP REST controllers while
 * ignoring non-`'http'` execution contexts (Kafka / RPC / WS) and dynamically excluding all Express mount paths
 * claimed in `Symbol.for('@stardustsorcery/nestjs-express-mounts')`.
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
export class RestModule extends RestConfigurableModuleClass {
  static override forRoot(options: RestModuleOptions = {}): DynamicModule {
    normalizeRestOptions(options);
    return super.forRoot(options);
  }

  static override forRootAsync(
    asyncOptions: RestModuleAsyncOptions,
  ): DynamicModule {
    assertSingleAsyncOption(asyncOptions);
    return super.forRootAsync(asyncOptions);
  }
}
