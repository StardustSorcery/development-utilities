import {REQUEST_ID_HEADER, resolveRequestId} from '@stardustsorcery/lib-common';
import {
  isStandardTrpcErrorData,
  type StandardTrpcErrorData,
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
export interface WebTrpcBatchOptions {
  /** Maximum URL character length for a batched GET request before splitting into another batch. */
  readonly maxURLLength?: number;
  /** Maximum number of operations coalesced into a single outbound HTTP batch. */
  readonly maxItems?: number;
}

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

type NormalizedHeaderRecord = Record<string, string | string[]>;

function defineOwnHeaderProperty(
  target: NormalizedHeaderRecord,
  key: string,
  value: string | string[],
): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

function hasNonEmptyHeaderValue(
  value: string | readonly string[] | undefined,
): boolean {
  if (typeof value === 'string') {
    return value.trim().length > 0;
  }
  if (Array.isArray(value)) {
    return value.some(
      item => typeof item === 'string' && item.trim().length > 0,
    );
  }
  return false;
}

function assertPositiveIntegerOption(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(
      `${name} must be a positive integer, received ${String(value)}.`,
    );
  }
}

function validateUrlOption(url: string | URL): string | URL {
  if (url instanceof URL) {
    return url;
  }
  if (typeof url !== 'string' || url.trim().length === 0) {
    throw new RangeError('Web tRPC client url must be a non-empty string.');
  }
  return url.trim();
}

function validateBatchOption(
  batch: boolean | WebTrpcBatchOptions,
): boolean | WebTrpcBatchOptions {
  if (typeof batch === 'boolean') {
    return batch;
  }
  if (batch.maxURLLength !== undefined) {
    assertPositiveIntegerOption('batch.maxURLLength', batch.maxURLLength);
  }
  if (batch.maxItems !== undefined) {
    assertPositiveIntegerOption('batch.maxItems', batch.maxItems);
  }
  return batch;
}

function mergeOutboundHeaders(
  rawHeaders: HTTPHeaders | undefined,
  injectRequestId: boolean,
  customGenerateRequestId: (() => string) | undefined,
): NormalizedHeaderRecord {
  const merged: NormalizedHeaderRecord = {};
  let hasExplicitRequestId = false;
  const emptyRequestIdKeys: string[] = [];

  if (rawHeaders !== undefined) {
    if (Symbol.iterator in rawHeaders) {
      for (const [key, value] of rawHeaders) {
        if (key.toLowerCase() === REQUEST_ID_HEADER) {
          if (hasNonEmptyHeaderValue(value)) {
            hasExplicitRequestId = true;
          } else {
            emptyRequestIdKeys.push(key);
          }
        }
        defineOwnHeaderProperty(merged, key, value);
      }
    } else {
      for (const [key, value] of Object.entries(rawHeaders)) {
        if (value === undefined) {
          continue;
        }
        if (key.toLowerCase() === REQUEST_ID_HEADER) {
          if (hasNonEmptyHeaderValue(value)) {
            hasExplicitRequestId = true;
          } else {
            emptyRequestIdKeys.push(key);
          }
        }
        defineOwnHeaderProperty(merged, key, value);
      }
    }
  }

  if (injectRequestId && !hasExplicitRequestId) {
    for (const emptyKey of emptyRequestIdKeys) {
      Reflect.deleteProperty(merged, emptyKey);
    }
    const requestId = resolveRequestId(
      undefined,
      customGenerateRequestId !== undefined
        ? {generate: customGenerateRequestId}
        : undefined,
    );
    defineOwnHeaderProperty(merged, REQUEST_ID_HEADER, requestId);
  }

  return merged;
}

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

  const validatedUrl = validateUrlOption(url);
  const validatedBatch = validateBatchOption(batch);

  const resolveHeaders = async (
    ctx: WebTrpcClientHeaderContext,
  ): Promise<HTTPHeaders> => {
    const rawHeaders =
      typeof headers === 'function' ? await headers(ctx) : headers;
    return mergeOutboundHeaders(
      rawHeaders,
      injectRequestId,
      customGenerateRequestId,
    );
  };

  let terminatingLink: TRPCLink<TRouter>;
  if (validatedBatch === false) {
    const linkOptions = {
      ...restHttpOptions,
      url: validatedUrl,
      headers: ({op}: {readonly op: Operation}) =>
        resolveHeaders({operations: [op]}),
    } as unknown as HTTPLinkOptions<AnyRouter['_def']['_config']['$types']>;
    const rawHttpLink: TRPCLink<AnyRouter> = httpLink(linkOptions);
    terminatingLink = rawHttpLink as TRPCLink<TRouter>;
  } else {
    const batchLimits =
      typeof validatedBatch === 'object'
        ? {
            ...(validatedBatch.maxURLLength !== undefined
              ? {maxURLLength: validatedBatch.maxURLLength}
              : {}),
            ...(validatedBatch.maxItems !== undefined
              ? {maxItems: validatedBatch.maxItems}
              : {}),
          }
        : {};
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
