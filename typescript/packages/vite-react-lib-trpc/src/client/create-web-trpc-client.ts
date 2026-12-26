import {resolveRequestId} from '@stardustsorcery/lib-common';
import {
  isStandardTrpcErrorData,
  mergeTrpcCorrelationHeaders,
  validateTrpcBatchOptions,
  validateTrpcClientUrl,
  type StandardTrpcErrorData,
  type TrpcBatchOptions,
} from '@stardustsorcery/lib-trpc';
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

/**
 * Batch limits forwarded to `@trpc/client`'s `httpBatchLink`.
 */
export type WebTrpcBatchOptions = TrpcBatchOptions;

/**
 * Unified operation context passed to dynamic `headers` callbacks for both `httpBatchLink` and `httpLink`.
 */
export interface WebTrpcClientHeaderContext {
  readonly operations: readonly [Operation, ...Operation[]];
}

/**
 * URL-backed HTTP configuration for {@link createWebTrpcClient}.
 */
export type WebTrpcClientUrlOptions<TRouter extends AnyRouter = AnyRouter> = {
  /** Target tRPC HTTP endpoint URL (non-empty string or `URL` instance). */
  readonly url: string | URL;
  /**
   * Controls outbound HTTP batching (`true` by default for single-user browser tabs via `httpBatchLink`;
   * set `false` for unbatched `httpLink`, or pass {@link WebTrpcBatchOptions} to cap batch size/URL length).
   */
  readonly batch?: boolean | WebTrpcBatchOptions;
  /** Static HTTP headers or an async/sync per-dispatch callback receiving {@link WebTrpcClientHeaderContext}. */
  readonly headers?:
    | HTTPHeaders
    | ((ctx: WebTrpcClientHeaderContext) => HTTPHeaders | Promise<HTTPHeaders>);
  /** Optional non-terminating links prepended ahead of the terminating HTTP link. */
  readonly links?: readonly TRPCLink<TRouter>[];
  /**
   * Automatically injects a fresh `x-request-id` header per outbound HTTP request/batch when no non-empty
   * `x-request-id` header is already present (`true` by default; set `false` for strict third-party CORS endpoints).
   */
  readonly injectRequestId?: boolean;
  /** Optional custom correlation ID generator validated via `@stardustsorcery/lib-common`'s `resolveRequestId`. */
  readonly generateRequestId?: () => string;
} & Omit<
  HTTPLinkOptions<TRouter['_def']['_config']['$types']>,
  'url' | 'headers'
>;

/**
 * Custom link-chain configuration for {@link createWebTrpcClient} (e.g. `splitLink`, `wsLink`, or `localLink`).
 */
export interface WebTrpcClientCustomLinksOptions<
  TRouter extends AnyRouter = AnyRouter,
> {
  readonly url?: undefined;
  /** Non-empty link chain ending in a custom terminating link. */
  readonly links: readonly [TRPCLink<TRouter>, ...TRPCLink<TRouter>[]];
}

/**
 * Options accepted by {@link createWebTrpcClient}.
 */
export type WebTrpcClientOptions<TRouter extends AnyRouter = AnyRouter> =
  WebTrpcClientUrlOptions<TRouter> | WebTrpcClientCustomLinksOptions<TRouter>;

function isCustomLinksOptions<TRouter extends AnyRouter>(
  options: WebTrpcClientOptions<TRouter>,
): options is WebTrpcClientCustomLinksOptions<TRouter> {
  return options.url === undefined;
}

/**
 * Creates a typed browser `@trpc/client` instance defaulting to `httpBatchLink` (`batch: true`)
 * with automatic per-request/batch `x-request-id` correlation header injection.
 */
export function createWebTrpcClient<TRouter extends AnyRouter = AnyRouter>(
  options: WebTrpcClientOptions<TRouter>,
): TRPCClient<TRouter> {
  if (isCustomLinksOptions(options)) {
    const rawLinks: unknown = options.links;
    if (!Array.isArray(rawLinks) || rawLinks.length === 0) {
      throw new RangeError(
        'Web tRPC client custom links mode requires at least one link.',
      );
    }
    const customLinks: TRPCLink<TRouter>[] = [...options.links];
    return createTRPCClient({
      router: routerType<TRouter>(),
      links: customLinks,
    });
  }

  const {
    url,
    batch = true,
    headers,
    links,
    injectRequestId = true,
    generateRequestId: customGenerateRequestId,
    ...restHttpOptions
  } = options;

  const validatedUrl = validateTrpcClientUrl(url, 'Web tRPC client');
  const validatedBatch = validateTrpcBatchOptions(
    batch,
    true,
    'Web tRPC client',
  );

  const resolveHeaders = async (
    ctx: WebTrpcClientHeaderContext,
  ): Promise<HTTPHeaders> => {
    const rawHeaders =
      typeof headers === 'function' ? await headers(ctx) : headers;
    return mergeTrpcCorrelationHeaders(
      rawHeaders,
      injectRequestId
        ? () =>
            resolveRequestId(
              undefined,
              customGenerateRequestId !== undefined
                ? {generate: customGenerateRequestId}
                : undefined,
            )
        : undefined,
    );
  };

  let terminatingLink: TRPCLink<TRouter>;
  if (!validatedBatch.enabled) {
    const linkOptions = {
      ...restHttpOptions,
      url: validatedUrl,
      headers: ({op}: {readonly op: Operation}) =>
        resolveHeaders({operations: [op]}),
    } as unknown as HTTPLinkOptions<AnyRouter['_def']['_config']['$types']>;
    const rawHttpLink: TRPCLink<AnyRouter> = httpLink(linkOptions);
    terminatingLink = rawHttpLink as TRPCLink<TRouter>;
  } else {
    const batchLimits = {
      ...(validatedBatch.maxURLLength !== undefined
        ? {maxURLLength: validatedBatch.maxURLLength}
        : {}),
      ...(validatedBatch.maxItems !== undefined
        ? {maxItems: validatedBatch.maxItems}
        : {}),
    };
    const batchLinkOptions = {
      ...restHttpOptions,
      ...batchLimits,
      url: validatedUrl,
      headers: ({opList}: {readonly opList: [Operation, ...Operation[]]}) =>
        resolveHeaders({operations: opList}),
    } as unknown as HTTPBatchLinkOptions<
      AnyRouter['_def']['_config']['$types']
    >;
    terminatingLink = httpBatchLink<AnyRouter>(
      batchLinkOptions,
    ) as TRPCLink<TRouter>;
  }

  const resolvedLinks: TRPCLink<TRouter>[] = [
    ...(links ?? []),
    terminatingLink,
  ];

  return createTRPCClient({
    router: routerType<TRouter>(),
    links: resolvedLinks,
  });
}

/**
 * Extracts typed {@link StandardTrpcErrorData} from an unknown caught error when it is a
 * `TRPCClientError` formatted by `@stardustsorcery/lib-trpc`'s `createTrpcErrorFormatter`.
 */
export function extractTrpcClientErrorData(
  error: unknown,
): StandardTrpcErrorData | undefined {
  return isTRPCClientError(error) && isStandardTrpcErrorData(error.data)
    ? error.data
    : undefined;
}
