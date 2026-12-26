import {
  ConfigurableModuleBuilder,
  type ConfigurableModuleAsyncOptions,
  type ConfigurableModuleOptionsFactory,
  type InjectionToken,
  type LoggerService,
  type ModuleMetadata,
  type Provider,
  type Type,
} from '@nestjs/common';
import {resolveStaticUrlPath} from '@stardustsorcery/lib-common';
import type {
  DefaultContextSentinel,
  InferRouterHandlers,
  TrpcErrorMapper,
} from '@stardustsorcery/lib-trpc';
import type {AnyRouter, inferRouterContext} from '@trpc/server';
import type {
  CreateExpressContextOptions,
  createExpressMiddleware,
} from '@trpc/server/adapters/express';

/**
 * Default URL path prefix on which `TrpcModule` mounts the tRPC HTTP middleware.
 */
export const DEFAULT_TRPC_PATH = '/trpc' as const;

/**
 * Default maximum number of batched procedure calls permitted in a single HTTP batch request.
 */
export const DEFAULT_TRPC_MAX_BATCH_SIZE = 100 as const;

type RootTrpcContext<TRouter extends AnyRouter, TContext> = [TContext] extends [
  DefaultContextSentinel,
]
  ? AnyRouter extends TRouter
    ? unknown
    : inferRouterContext<TRouter>
  : TContext;

/**
 * DI token under which {@link TrpcOptions} is registered inside `TrpcModule`.
 */
export const TRPC_MODULE_OPTIONS = Symbol.for(
  '@stardustsorcery/nestjs-lib-trpc/TRPC_MODULE_OPTIONS',
);

/**
 * DI-managed factory interface producing the tRPC context for each incoming HTTP request.
 */
export interface TrpcContextFactory<TContext = unknown> {
  createContext(
    opts: CreateExpressContextOptions,
  ): TContext | Promise<TContext>;
}

/**
 * Factory definition assembling a router handler tree from one or more NestJS DI providers.
 */
export interface TrpcHandlersFactory<
  TRouter extends AnyRouter,
  TContext = DefaultContextSentinel,
> {
  /** Factory function returning the handler implementation tree for `TRouter`. */
  readonly useFactory: (
    ...args: never[]
  ) =>
    | InferRouterHandlers<TRouter, TContext>
    | Promise<InferRouterHandlers<TRouter, TContext>>;
  /** Ordered NestJS DI tokens injected into `useFactory`. */
  readonly inject?: readonly InjectionToken[];
}

/**
 * Accepted handler specifications for {@link TrpcOptions.handlers}:
 * - a `@Injectable()` handler class constructor (`Type<InferRouterHandlers<...>>`),
 * - a DI factory `{ useFactory, inject? }`, or
 * - a plain handler object.
 */
export type TrpcHandlersOption<
  TRouter extends AnyRouter,
  TContext = DefaultContextSentinel,
> =
  | Type<InferRouterHandlers<TRouter, TContext>>
  | TrpcHandlersFactory<TRouter, TContext>
  | InferRouterHandlers<TRouter, TContext>;

/**
 * Telemetry callback receiving unredacted server-side `TRPCError` instances (including original `cause`).
 */
export type TrpcErrorHandler<TRouter extends AnyRouter = AnyRouter> =
  NonNullable<
    Parameters<typeof createExpressMiddleware<TRouter>>[0]['onError']
  >;

/**
 * Callback setting custom HTTP response status or headers (`Cache-Control`, etc.) from tRPC call results.
 */
export type TrpcResponseMetaFn<TRouter extends AnyRouter = AnyRouter> =
  NonNullable<
    Parameters<typeof createExpressMiddleware<TRouter>>[0]['responseMeta']
  >;

/**
 * Runtime tRPC adapter options shared by `TrpcModule.forRoot` and `TrpcModule.forRootAsync`.
 */
export interface TrpcOptions<
  TRouter extends AnyRouter = AnyRouter,
  TContext = DefaultContextSentinel,
> {
  /**
   * Static URL path prefix on which the tRPC Express middleware is mounted
   * (unaffected by `app.setGlobalPrefix(...)`). Must not be `'/'` or contain wildcard/parameter tokens.
   *
   * @default '/trpc'
   */
  readonly path?: string;

  /** Stub contract router created with `@stardustsorcery/lib-trpc`. */
  readonly router: TRouter;

  /** Procedure handler implementations bound to `router`. */
  readonly handlers: TrpcHandlersOption<TRouter, TContext>;

  /** Inline per-request context builder (takes precedence over `contextFactory` when both are provided). */
  readonly createContext?: (
    opts: CreateExpressContextOptions,
  ) =>
    | RootTrpcContext<TRouter, TContext>
    | Promise<RootTrpcContext<TRouter, TContext>>;

  /** DI-managed {@link TrpcContextFactory} class producing per-request tRPC context. */
  readonly contextFactory?: Type<
    TrpcContextFactory<RootTrpcContext<TRouter, TContext>>
  >;

  /**
   * Optional custom exception mapper evaluated before built-in NestJS `HttpException`
   * and `lib-common` `BaseError` translation.
   */
  readonly mapError?: TrpcErrorMapper;

  /**
   * Whether to include error stack traces (`data.stack`) in wire responses.
   * Keep `false` in production to prevent internal stack disclosure.
   *
   * @default false
   */
  readonly exposeStackTrace?: boolean;

  /**
   * Maximum number of procedure calls allowed in a single HTTP batch request.
   * Protects against batch-amplification DoS attacks.
   *
   * @default 100
   */
  readonly maxBatchSize?: number;

  /**
   * Whether HTTP request batching (`?batch=1`) is enabled.
   *
   * @default true
   */
  readonly allowBatching?: boolean;

  /**
   * Whether clients may invoke `query` procedures via `POST` (`methodOverride`).
   *
   * @default false
   */
  readonly allowMethodOverride?: boolean;

  /**
   * Custom HTTP response metadata hook (composed over built-in `Retry-After` header propagation).
   */
  readonly responseMeta?: TrpcResponseMetaFn<TRouter>;

  /**
   * Server-side error telemetry hook invoked with the unredacted `TRPCError` and `cause`.
   */
  readonly onError?: TrpcErrorHandler<TRouter>;

  /**
   * Custom NestJS `LoggerService` used for `5xx` error logging, or `false` to disable built-in error logging.
   */
  readonly logger?: LoggerService | false;
}

/**
 * Extra NestJS module-graph options supported by `TrpcModule.forRoot` and `TrpcModule.forRootAsync`.
 */
export interface TrpcModuleExtraOptions {
  readonly imports?: ModuleMetadata['imports'];
  readonly extraProviders?: Provider[];
}

export const {ConfigurableModuleClass: TrpcConfigurableModuleClass} =
  new ConfigurableModuleBuilder<TrpcOptions<AnyRouter, unknown>>({
    optionsInjectionToken: TRPC_MODULE_OPTIONS,
    alwaysTransient: true,
  })
    .setClassMethodName('forRoot')
    .setFactoryMethodName('createTrpcOptions')
    .setExtras<TrpcModuleExtraOptions>(
      {imports: undefined, extraProviders: undefined},
      (definition, extras) => ({
        ...definition,
        imports: [...(definition.imports ?? []), ...(extras.imports ?? [])],
        providers: [
          ...(definition.providers ?? []),
          ...(extras.extraProviders ?? []),
        ],
      }),
    )
    .build();

/**
 * Synchronous registration options for `TrpcModule.forRoot`.
 */
export type TrpcModuleOptions<
  TRouter extends AnyRouter = AnyRouter,
  TContext = DefaultContextSentinel,
> = TrpcOptions<TRouter, TContext> & TrpcModuleExtraOptions;

/**
 * DI class interface for `useClass` / `useExisting` in `TrpcModule.forRootAsync`.
 */
export type TrpcOptionsFactory<
  TRouter extends AnyRouter = AnyRouter,
  TContext = DefaultContextSentinel,
> = ConfigurableModuleOptionsFactory<
  TrpcOptions<TRouter, TContext>,
  'createTrpcOptions'
>;

/**
 * Asynchronous registration options for `TrpcModule.forRootAsync`.
 */
export type TrpcModuleAsyncOptions<
  TRouter extends AnyRouter = AnyRouter,
  TContext = DefaultContextSentinel,
> = ConfigurableModuleAsyncOptions<
  TrpcOptions<TRouter, TContext>,
  'createTrpcOptions'
> & {
  readonly extraProviders?: Provider[];
};

export interface ValidatedTrpcConfig {
  readonly mountPath: string;
  readonly exposeStackTrace: boolean;
  readonly maxBatchSize: number;
}

/**
 * Normalizes and validates a tRPC Express mount path via {@link resolveStaticUrlPath}
 * (defaulting blank/omitted values to `'/trpc'`, rejecting root `'/'` and wildcard/parameter tokens).
 */
export function resolveTrpcMountPath(rawPath?: string): string {
  return resolveStaticUrlPath(rawPath, DEFAULT_TRPC_PATH, {
    disallowRoot: true,
    label: 'TrpcModule path',
  });
}

export function validateTrpcOptions(options: TrpcOptions): ValidatedTrpcConfig {
  const mountPath = resolveTrpcMountPath(options.path);
  const maxBatchSize = options.maxBatchSize ?? DEFAULT_TRPC_MAX_BATCH_SIZE;
  if (!Number.isInteger(maxBatchSize) || maxBatchSize < 1) {
    throw new RangeError(
      `TrpcModule maxBatchSize must be a positive integer, received ${String(maxBatchSize)}.`,
    );
  }
  return {
    mountPath,
    exposeStackTrace: options.exposeStackTrace === true,
    maxBatchSize,
  };
}
