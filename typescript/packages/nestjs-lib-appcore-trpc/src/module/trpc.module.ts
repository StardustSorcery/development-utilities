import {
  Inject,
  Logger,
  Module,
  Optional,
  type DynamicModule,
  type InjectionToken,
  type LoggerService,
  type OnModuleInit,
  type Type,
} from '@nestjs/common';
import {HttpAdapterHost, ModuleRef} from '@nestjs/core';
import {sanitizeRequestId} from '@stardustsorcery/lib-common';
import {
  implementRouter,
  isServerTrpcErrorCode,
  type DefaultContextSentinel,
  type InferRouterHandlers,
} from '@stardustsorcery/lib-trpc';
import {
  RequestContextService,
  claimExpressMountPaths,
  ensureHttpRequestContext,
  formatErrorForLog,
  formatRetryAfterHeader,
  getRequestId,
  runInHttpRequestContext,
  type HttpRequestLike,
  type HttpResponseLike,
} from '@stardustsorcery/nestjs-lib-appcore';
import type {AnyRouter} from '@trpc/server';
import {
  createExpressMiddleware,
  type CreateExpressContextOptions,
} from '@trpc/server/adapters/express';
import {
  createNestTrpcErrorMapper,
  mapNestExceptionToTrpcError,
  resolveTrpcRetryAfterSeconds,
} from '../errors/nestjs-http-exception.mapper.js';
import {createTrpcExpressErrorMiddleware} from '../errors/trpc-express-error.middleware.js';
import {
  TRPC_MODULE_OPTIONS,
  TrpcConfigurableModuleClass,
  validateTrpcOptions,
  type TrpcContextFactory,
  type TrpcErrorHandler,
  type TrpcHandlersFactory,
  type TrpcHandlersOption,
  type TrpcModuleAsyncOptions,
  type TrpcModuleOptions,
  type TrpcOptions,
  type TrpcResponseMetaFn,
} from './trpc-module.options.js';

interface ExpressAppLike {
  use(path: string, ...handlers: unknown[]): unknown;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isHandlersFactory<TRouter extends AnyRouter, TContext>(
  handlers: TrpcHandlersOption<TRouter, TContext>,
): handlers is TrpcHandlersFactory<TRouter, TContext> {
  return (
    typeof handlers === 'object' &&
    'useFactory' in handlers &&
    typeof handlers.useFactory === 'function'
  );
}

function assertSingleAsyncOption<TRouter extends AnyRouter, TContext>(
  asyncOptions: TrpcModuleAsyncOptions<TRouter, TContext>,
): void {
  const configured = [
    asyncOptions.useFactory !== undefined,
    asyncOptions.useClass !== undefined,
    asyncOptions.useExisting !== undefined,
  ].filter(Boolean).length;

  if (configured !== 1) {
    throw new Error(
      'TrpcModule.forRootAsync requires exactly one of "useFactory", "useClass", or "useExisting".',
    );
  }
}

/**
 * Dynamic NestJS module binding `@stardustsorcery/lib-trpc` stub contract routers to DI-managed handlers
 * and mounting them onto the Express HTTP adapter with:
 * - automatic `lib-common` `BaseError` and NestJS `HttpException` -> `TRPCError` translation,
 * - strict `5xx` wire message & stack trace masking while preserving unredacted `TRPCError` + `cause` for `onError` & `Logger`,
 * - `nestjs-lib-appcore` correlation `RequestContext` (`AsyncLocalStorage` + `X-Request-Id` header echoing & `data.requestId`),
 * - `/trpc`-scoped Express error isolation (`400` malformed JSON -> tRPC `PARSE_ERROR`, `413` -> `PAYLOAD_TOO_LARGE`).
 */
@Module({})
export class TrpcModule
  extends TrpcConfigurableModuleClass
  implements OnModuleInit
{
  private readonly defaultLogger = new Logger(TrpcModule.name);

  constructor(
    @Inject(TRPC_MODULE_OPTIONS)
    private readonly options: TrpcOptions,
    private readonly moduleRef: ModuleRef,
    @Optional()
    private readonly requestContextService?: RequestContextService,
    @Optional()
    private readonly httpAdapterHost?: HttpAdapterHost,
  ) {
    super();
  }

  /**
   * Registers {@link TrpcModule} synchronously.
   */
  static override forRoot<
    TRouter extends AnyRouter,
    TContext = DefaultContextSentinel,
  >(options: TrpcModuleOptions<TRouter, TContext>): DynamicModule {
    validateTrpcOptions(options as unknown as TrpcOptions);
    return super.forRoot(options as unknown as TrpcModuleOptions);
  }

  /**
   * Registers {@link TrpcModule} asynchronously (`useFactory`, `useClass`, or `useExisting`).
   */
  static override forRootAsync<
    TRouter extends AnyRouter,
    TContext = DefaultContextSentinel,
  >(asyncOptions: TrpcModuleAsyncOptions<TRouter, TContext>): DynamicModule {
    assertSingleAsyncOption(asyncOptions);
    return super.forRootAsync(
      asyncOptions as unknown as TrpcModuleAsyncOptions,
    );
  }

  async onModuleInit(): Promise<void> {
    const config = validateTrpcOptions(this.options);

    // Skip HTTP mounting in standalone ApplicationContext (CLI / worker without HTTP server).
    const httpAdapter = this.httpAdapterHost?.httpAdapter;
    if (!httpAdapter) {
      return;
    }

    const adapterType = httpAdapter.getType();
    if (adapterType !== 'express') {
      throw new Error(
        `TrpcModule requires the Express HTTP adapter, but received "${adapterType}".`,
      );
    }

    const expressApp = httpAdapter.getInstance<ExpressAppLike & object>();
    claimExpressMountPaths(expressApp, [config.mountPath], TrpcModule.name);

    const resolvedHandlers = await this.resolveHandlers(this.options.handlers);
    const createContext = await this.resolveCreateContext();

    const implementedRouter = implementRouter<AnyRouter, unknown>(
      this.options.router,
      resolvedHandlers,
      {
        mapError: createNestTrpcErrorMapper(this.options.mapError),
        includeStack: config.exposeStackTrace,
        resolveRequestId: () => this.resolveActiveRequestId(),
      },
    );

    const correlationGuardMiddleware = (
      req: HttpRequestLike,
      res: HttpResponseLike,
      next: () => void,
    ): void => {
      runInHttpRequestContext(req, res, next);
    };

    const trpcMiddleware = createExpressMiddleware({
      router: implementedRouter,
      createContext,
      maxBatchSize: config.maxBatchSize,
      ...(this.options.allowBatching !== undefined
        ? {allowBatching: this.options.allowBatching}
        : {}),
      ...(this.options.allowMethodOverride !== undefined
        ? {allowMethodOverride: this.options.allowMethodOverride}
        : {}),
      responseMeta: this.buildResponseMeta(),
      onError: errorOpts => {
        this.notifyError(errorOpts);
      },
    });

    const expressErrorMiddleware = createTrpcExpressErrorMiddleware({
      router: implementedRouter,
      mapError: this.options.mapError,
      notifyError: ({error, path, req}) => {
        this.notifyError({
          error,
          type: 'unknown',
          path,
          req: req as unknown as Parameters<TrpcErrorHandler>[0]['req'],
          input: undefined,
          ctx: undefined,
        });
      },
    });

    expressApp.use(
      config.mountPath,
      correlationGuardMiddleware,
      trpcMiddleware,
      expressErrorMiddleware,
    );
  }

  private resolveActiveRequestId(): string | undefined {
    return this.requestContextService?.getRequestId() ?? getRequestId();
  }

  private resolveLogger(): LoggerService | undefined {
    if (this.options.logger === false) {
      return undefined;
    }
    return this.options.logger ?? this.defaultLogger;
  }

  private notifyError(errorOpts: Parameters<TrpcErrorHandler>[0]): void {
    const requestId = this.resolveErrorRequestId(errorOpts.ctx, errorOpts.req);
    const activeLogger = this.resolveLogger();

    if (isServerTrpcErrorCode(errorOpts.error.code) && activeLogger) {
      const parts = [
        `Unhandled tRPC exception (${errorOpts.error.code})`,
        `on ${errorOpts.type} ${errorOpts.path ?? '<unknown>'}`,
        ...(requestId !== undefined ? [`[requestId=${requestId}]`] : []),
      ];
      activeLogger.error(parts.join(' '), formatErrorForLog(errorOpts.error));
    }

    if (this.options.onError !== undefined) {
      try {
        this.options.onError(errorOpts);
      } catch (hookError) {
        if (activeLogger) {
          const suffix =
            requestId !== undefined ? ` [requestId=${requestId}]` : '';
          activeLogger.error(
            `TrpcModule onError callback threw an unexpected error${suffix}`,
            formatErrorForLog(hookError),
          );
        }
      }
    }
  }

  private resolveErrorRequestId(
    ctx: unknown,
    req: HttpRequestLike | undefined,
  ): string | undefined {
    const activeId = this.resolveActiveRequestId();
    if (activeId !== undefined) {
      return activeId;
    }

    if (
      isObjectRecord(ctx) &&
      'requestId' in ctx &&
      typeof ctx.requestId === 'string'
    ) {
      const sanitized = sanitizeRequestId(ctx.requestId);
      if (sanitized !== undefined) {
        return sanitized;
      }
    }

    if (
      req !== undefined &&
      typeof (req as {readonly headers?: unknown}).headers === 'object' &&
      (req as {readonly headers?: unknown}).headers !== null
    ) {
      return ensureHttpRequestContext(req).requestId;
    }

    return undefined;
  }

  private buildResponseMeta(): TrpcResponseMetaFn {
    return metaOpts => {
      let retryAfterHeader: string | undefined;

      if (
        !metaOpts.eagerGeneration &&
        metaOpts.data.length > 0 &&
        metaOpts.data.every(item => 'error' in item) &&
        metaOpts.errors.length > 0
      ) {
        const firstCode = metaOpts.errors[0]?.code;
        if (
          (firstCode === 'TOO_MANY_REQUESTS' ||
            firstCode === 'SERVICE_UNAVAILABLE') &&
          metaOpts.errors.every(err => err.code === firstCode)
        ) {
          let maxRetryAfter: number | undefined;
          for (const err of metaOpts.errors) {
            const candidate = resolveTrpcRetryAfterSeconds(err);
            if (
              candidate !== undefined &&
              (maxRetryAfter === undefined || candidate > maxRetryAfter)
            ) {
              maxRetryAfter = candidate;
            }
          }
          retryAfterHeader = formatRetryAfterHeader(maxRetryAfter);
        }
      }

      if (this.options.responseMeta === undefined) {
        return retryAfterHeader !== undefined
          ? {headers: new Headers([['Retry-After', retryAfterHeader]])}
          : {};
      }

      const userMeta = this.options.responseMeta(metaOpts);
      if (retryAfterHeader === undefined) {
        return userMeta;
      }

      const mergedHeaders = new Headers([['Retry-After', retryAfterHeader]]);
      if (userMeta.headers !== undefined) {
        if (userMeta.headers instanceof Headers) {
          for (const [key, value] of userMeta.headers.entries()) {
            mergedHeaders.set(key, value);
          }
        } else {
          for (const [key, value] of Object.entries(userMeta.headers)) {
            if (Array.isArray(value)) {
              mergedHeaders.delete(key);
              for (const item of value) {
                mergedHeaders.append(key, item);
              }
            } else if (typeof value === 'string') {
              mergedHeaders.set(key, value);
            }
          }
        }
      }

      return {
        ...(userMeta.status !== undefined ? {status: userMeta.status} : {}),
        headers: mergedHeaders,
      };
    };
  }

  private async resolveProvider<T = unknown>(
    token: InjectionToken<T>,
  ): Promise<T> {
    try {
      return this.moduleRef.get<T>(token, {strict: false});
    } catch (error) {
      if (typeof token === 'function') {
        return await this.moduleRef.create<T>(token as Type<T>);
      }
      throw error;
    }
  }

  private async resolveHandlers(
    handlers: TrpcHandlersOption<AnyRouter, unknown>,
  ): Promise<InferRouterHandlers<AnyRouter, unknown>> {
    if (typeof handlers === 'function') {
      return this.resolveProvider<InferRouterHandlers<AnyRouter, unknown>>(
        handlers,
      );
    }

    if (isHandlersFactory(handlers)) {
      const injectedDeps: unknown[] = await Promise.all(
        (handlers.inject ?? []).map(token => this.resolveProvider(token)),
      );
      const factory = handlers.useFactory as (
        ...args: unknown[]
      ) =>
        | InferRouterHandlers<AnyRouter, unknown>
        | Promise<InferRouterHandlers<AnyRouter, unknown>>;
      return factory(...injectedDeps);
    }

    return handlers;
  }

  private async resolveCreateContext(): Promise<
    (opts: CreateExpressContextOptions) => Promise<unknown>
  > {
    let rawCreateContext: (opts: CreateExpressContextOptions) => unknown;

    if (this.options.createContext !== undefined) {
      rawCreateContext = this.options.createContext;
    } else if (this.options.contextFactory !== undefined) {
      const factory = await this.resolveProvider<TrpcContextFactory>(
        this.options.contextFactory,
      );
      rawCreateContext = (opts: CreateExpressContextOptions) =>
        factory.createContext(opts);
    } else {
      rawCreateContext = () => ({});
    }

    return async (opts: CreateExpressContextOptions): Promise<unknown> => {
      ensureHttpRequestContext(opts.req, opts.res);
      try {
        return await rawCreateContext(opts);
      } catch (error) {
        throw mapNestExceptionToTrpcError(error, this.options.mapError);
      }
    };
  }
}
