import {
  generateRequestId,
  sanitizeRequestId,
} from '@stardustsorcery/lib-common';
import {
  isStandardTrpcErrorData,
  mergeTrpcCorrelationHeaders,
  validateTrpcBatchOptions,
  validateTrpcClientUrl,
  type StandardTrpcErrorData,
  type TrpcBatchOptions,
} from '@stardustsorcery/lib-trpc';
import {getRequestId} from '@stardustsorcery/nestjs-lib-common';
import {
  createTRPCClient,
  httpBatchLink,
  httpLink,
  isTRPCClientError,
  routerType,
  type HTTPBatchLinkOptions,
  type HTTPHeaders,
  type HTTPLinkOptions,
  type Operation,
  type TRPCClient,
  type TRPCLink,
} from '@trpc/client';
import type {AnyRouter} from '@trpc/server';

export type {TrpcBatchOptions};

/**
 * Per-request / per-batch operation context passed to {@link TrpcClientHeadersResolver}.
 */
export interface TrpcClientHeaderContext {
  readonly operations: readonly [Operation, ...Operation[]];
}

/**
 * Dynamic outbound header callback evaluated for each HTTP call (`[op]`) or HTTP batch (`opList`).
 */
export type TrpcClientHeadersResolver = (
  context: TrpcClientHeaderContext,
) => HTTPHeaders | Promise<HTTPHeaders>;

/**
 * Transport options forwarded to `@trpc/client`'s `httpLink` / `httpBatchLink`,
 * preserving compile-time `transformer` enforcement inferred from `TRouter`.
 */
export type NestTrpcHttpTransportOptions<TRouter extends AnyRouter> = Omit<
  HTTPLinkOptions<TRouter['_def']['_config']['$types']>,
  'url' | 'headers'
>;

/**
 * Standard URL-based configuration for {@link createNestTrpcClient}.
 */
export type NestTrpcClientUrlOptions<TRouter extends AnyRouter = AnyRouter> = {
  /**
   * Target upstream tRPC HTTP endpoint (e.g. `'http://billing-service:3000/trpc'`).
   */
  readonly url: string | URL;
  /**
   * Outbound HTTP batching configuration.
   *
   * Defaults to `false` (`httpLink`) on the server so concurrent incoming NestJS requests
   * handled in the same event-loop tick never share an outbound HTTP batch or bleed
   * per-request `AsyncLocalStorage` correlation/auth headers across tenants.
   *
   * @default false
   */
  readonly batch?: boolean | TrpcBatchOptions;
  /**
   * Static outbound headers or dynamic per-request/per-batch header factory.
   */
  readonly headers?: HTTPHeaders | TrpcClientHeadersResolver;
  /**
   * Optional non-terminating middleware links (e.g. `retryLink`, `loggerLink`)
   * executed before the built-in terminating HTTP link.
   */
  readonly links?: readonly TRPCLink<TRouter>[];
  /**
   * Hook returning the active request correlation ID.
   *
   * Defaults to `getRequestId` from `@stardustsorcery/nestjs-lib-common` so active ambient
   * `RequestContext` IDs propagate automatically across downstream microservice calls.
   * Pass `false` to disable automatic correlation ID propagation.
   *
   * @default getRequestId
   */
  readonly resolveRequestId?: (() => string | undefined) | false;
  /**
   * When `true`, generates a fresh UUID v4 `x-request-id` via `generateRequestId()` whenever
   * `resolveRequestId` returns `undefined` / an invalid value or is disabled (useful for cron/CLI tasks).
   *
   * @default false
   */
  readonly generateFallbackRequestId?: boolean;
} & NestTrpcHttpTransportOptions<TRouter>;

/**
 * Advanced link-chain override configuration for {@link createNestTrpcClient}
 * (e.g. `localLink`, `splitLink`, or `wsLink`).
 */
export interface NestTrpcClientCustomLinksOptions<
  TRouter extends AnyRouter = AnyRouter,
> {
  readonly url?: undefined;
  /**
   * Complete link chain ending in a terminating `@trpc/client` link.
   */
  readonly links: readonly [TRPCLink<TRouter>, ...TRPCLink<TRouter>[]];
}

/**
 * Configuration options for {@link createNestTrpcClient}.
 */
export type NestTrpcClientOptions<TRouter extends AnyRouter = AnyRouter> =
  NestTrpcClientUrlOptions<TRouter> | NestTrpcClientCustomLinksOptions<TRouter>;

const TRPC_UNTYPED_CLIENT_SYMBOL = Symbol.for('trpc_untypedClient');

const IGNORED_PROXY_PROPERTY_NAMES: ReadonlySet<string> = new Set([
  'then',
  'onModuleInit',
  'onApplicationBootstrap',
  'onModuleDestroy',
  'beforeApplicationShutdown',
  'onApplicationShutdown',
]);

function wrapNestLifecycleSafeClient<TRouter extends AnyRouter>(
  client: TRPCClient<TRouter>,
): TRPCClient<TRouter> {
  return new Proxy(client, {
    get(target, property, receiver): unknown {
      if (typeof property === 'symbol') {
        return property === TRPC_UNTYPED_CLIENT_SYMBOL
          ? Reflect.get(target, property, receiver)
          : undefined;
      }
      if (IGNORED_PROXY_PROPERTY_NAMES.has(property)) {
        return undefined;
      }
      return Reflect.get(target, property, receiver);
    },
  });
}

/**
 * Validates {@link NestTrpcClientOptions} eagerly, throwing {@link RangeError} on invalid configuration.
 */
export function validateNestTrpcClientOptions<TRouter extends AnyRouter>(
  options: NestTrpcClientOptions<TRouter>,
): void {
  if (options.url === undefined) {
    const candidateLinks: unknown = options.links;
    if (!Array.isArray(candidateLinks) || candidateLinks.length === 0) {
      throw new RangeError(
        'createNestTrpcClient requires either a non-empty "url" or a non-empty custom "links" chain.',
      );
    }
    return;
  }

  validateTrpcClientUrl(options.url, 'createNestTrpcClient');
  validateTrpcBatchOptions(options.batch, false, 'createNestTrpcClient');
}

/**
 * Creates a typed `@trpc/client` v11 {@link TRPCClient} configured for NestJS / Node.js services:
 * - defaults to unbatched `httpLink` (`batch: false`) to isolate concurrent incoming requests & `AsyncLocalStorage` headers,
 * - defaults `resolveRequestId` to `getRequestId` from `@stardustsorcery/nestjs-lib-common` (disable with `resolveRequestId: false`),
 * - supports custom middleware `links`, opt-in `httpBatchLink`, or full custom terminating `links`.
 */
export function createNestTrpcClient<TRouter extends AnyRouter = AnyRouter>(
  options: NestTrpcClientOptions<TRouter>,
): TRPCClient<TRouter> {
  if (options.url === undefined) {
    const candidateLinks: unknown = options.links;
    if (!Array.isArray(candidateLinks) || candidateLinks.length === 0) {
      throw new RangeError(
        'createNestTrpcClient requires either a non-empty "url" or a non-empty custom "links" chain.',
      );
    }
    const customLinks: TRPCLink<TRouter>[] = [...options.links];
    return wrapNestLifecycleSafeClient(
      createTRPCClient({
        router: routerType<TRouter>(),
        links: customLinks,
      }),
    );
  }

  const validatedUrl = validateTrpcClientUrl(
    options.url,
    'createNestTrpcClient',
  );
  const batchConfig = validateTrpcBatchOptions(
    options.batch,
    false,
    'createNestTrpcClient',
  );

  const rawOptions = options as Record<string, unknown>;
  const transportBase: Record<string, unknown> = {
    url: validatedUrl,
    ...(options.fetch !== undefined ? {fetch: options.fetch} : {}),
    ...(options.methodOverride !== undefined
      ? {methodOverride: options.methodOverride}
      : {}),
    ...(options.pathSeparator !== undefined
      ? {pathSeparator: options.pathSeparator}
      : {}),
    ...('transformer' in rawOptions && rawOptions.transformer !== undefined
      ? {transformer: rawOptions.transformer}
      : {}),
  };

  const requestIdResolver =
    options.resolveRequestId === false
      ? undefined
      : (options.resolveRequestId ?? getRequestId);

  const resolveOutboundHeaders = async (
    operations: readonly [Operation, ...Operation[]],
  ): Promise<HTTPHeaders> => {
    const baseHeaders =
      typeof options.headers === 'function'
        ? await options.headers({operations})
        : options.headers;
    return mergeTrpcCorrelationHeaders(
      baseHeaders,
      () =>
        sanitizeRequestId(requestIdResolver?.()) ??
        (options.generateFallbackRequestId === true
          ? generateRequestId()
          : undefined),
    );
  };

  let terminatingLink: TRPCLink<TRouter>;
  if (batchConfig.enabled) {
    const batchOptions = {
      ...transportBase,
      ...(batchConfig.maxURLLength !== undefined
        ? {maxURLLength: batchConfig.maxURLLength}
        : {}),
      ...(batchConfig.maxItems !== undefined
        ? {maxItems: batchConfig.maxItems}
        : {}),
      headers: ({opList}: {readonly opList: [Operation, ...Operation[]]}) =>
        resolveOutboundHeaders(opList),
    } as unknown as HTTPBatchLinkOptions<TRouter['_def']['_config']['$types']>;
    terminatingLink = httpBatchLink<TRouter>(batchOptions);
  } else {
    const singleOptions = {
      ...transportBase,
      headers: ({op}: {readonly op: Operation}) => resolveOutboundHeaders([op]),
    } as unknown as HTTPLinkOptions<TRouter['_def']['_config']['$types']>;
    terminatingLink = httpLink<TRouter>(singleOptions);
  }

  const links: TRPCLink<TRouter>[] = [
    ...(options.links ?? []),
    terminatingLink,
  ];

  return wrapNestLifecycleSafeClient(
    createTRPCClient({
      router: routerType<TRouter>(),
      links,
    }),
  );
}

/**
 * Safely extracts {@link StandardTrpcErrorData} (`appCode`, `requestId`, `retryable`, `retryAfterSeconds`, `errors`)
 * from a thrown `TRPCClientError` returned by an upstream `@stardustsorcery/lib-trpc` server.
 */
export function extractTrpcClientErrorData(
  error: unknown,
): StandardTrpcErrorData | undefined {
  if (!isTRPCClientError(error)) {
    return undefined;
  }
  const rawData: unknown = error.data;
  return isStandardTrpcErrorData(rawData) ? rawData : undefined;
}
