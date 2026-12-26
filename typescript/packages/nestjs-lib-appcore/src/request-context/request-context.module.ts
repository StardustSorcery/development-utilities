import {
  Inject,
  Module,
  Optional,
  type DynamicModule,
  type OnModuleInit,
} from '@nestjs/common';
import {HttpAdapterHost} from '@nestjs/core';
import {RequestContextService} from '@stardustsorcery/nestjs-lib-common';
import {assertSingleAsyncOption} from '../internal/module-utils.js';
import {
  REQUEST_CONTEXT_MODULE_OPTIONS,
  RequestContextConfigurableModuleClass,
  type HttpRequestLike,
  type HttpResponseLike,
  type RequestContextModuleAsyncOptions,
  type RequestContextModuleOptions,
  type RequestContextOptions,
} from './request-context-module.options.js';
import {
  assertValidRequestContextOptions,
  runInHttpRequestContext,
} from './request-context.service.js';

const HOOK_INSTALLED_SYMBOL = Symbol.for(
  '@stardustsorcery/nestjs-lib-appcore/requestContextHookInstalled',
);

type AdapterRequestHook = (
  req: HttpRequestLike,
  res: HttpResponseLike,
  done: () => void,
) => Promise<void> | void;

interface ExpressLikeHttpAdapter {
  getType(): string;
  onRequestHook?: AdapterRequestHook | undefined;
  setOnRequestHook(hook: AdapterRequestHook): void;
}

/**
 * App-layer NestJS HTTP ingress correlation module installing an Express `onRequestHook`
 * that validates/generates `x-request-id`, parses W3C `traceparent`, echoes `X-Request-Id`,
 * and populates `@stardustsorcery/nestjs-lib-common`'s ambient `AsyncLocalStorage<RequestContext>`.
 *
 * Gracefully no-ops in headless `{ http: false }` `ApplicationContext` workers and batch jobs.
 */
@Module({
  providers: [RequestContextService],
  exports: [RequestContextService],
})
export class RequestContextModule
  extends RequestContextConfigurableModuleClass
  implements OnModuleInit
{
  constructor(
    @Optional()
    @Inject(REQUEST_CONTEXT_MODULE_OPTIONS)
    private readonly options: RequestContextOptions = {},
    @Optional()
    private readonly httpAdapterHost?: HttpAdapterHost,
  ) {
    super();
  }

  static override forRoot(
    options: RequestContextModuleOptions = {},
  ): DynamicModule {
    assertValidRequestContextOptions(options);
    return super.forRoot(options);
  }

  static override forRootAsync(
    asyncOptions: RequestContextModuleAsyncOptions,
  ): DynamicModule {
    assertSingleAsyncOption(RequestContextModule.name, asyncOptions);
    return super.forRootAsync(asyncOptions);
  }

  onModuleInit(): void {
    assertValidRequestContextOptions(this.options);
    if (this.options.enabled === false) {
      return;
    }

    // Skip HTTP hook installation in headless ApplicationContext ({ http: false } worker/job).
    const rawAdapter = this.httpAdapterHost?.httpAdapter as
      (ExpressLikeHttpAdapter & Record<symbol, unknown>) | undefined;
    if (!rawAdapter) {
      return;
    }

    const adapterType = rawAdapter.getType();
    if (adapterType !== 'express') {
      throw new Error(
        `RequestContextModule requires the Express HTTP adapter, but received "${adapterType}".`,
      );
    }

    if (rawAdapter[HOOK_INSTALLED_SYMBOL] === true) {
      return;
    }

    Object.defineProperty(rawAdapter, HOOK_INSTALLED_SYMBOL, {
      value: true,
      enumerable: false,
      configurable: true,
    });

    const previousHook = rawAdapter.onRequestHook;
    rawAdapter.setOnRequestHook((req, res, done) =>
      runInHttpRequestContext(
        req,
        res,
        () => {
          if (typeof previousHook === 'function') {
            return previousHook.call(rawAdapter, req, res, done);
          }
          done();
          return undefined;
        },
        this.options,
      ),
    );
  }
}
