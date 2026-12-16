import {
  REQUEST_ID_HEADER,
  generateRequestId,
  sanitizeRequestId,
} from '@stardustsorcery/lib-common';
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
 * Optional limits when outbound HTTP batching (`httpBatchLink`) is explicitly enabled.
 */
export interface TrpcBatchOptions {
  /**
   * Maximum character length of a batched `GET` URL before splitting into a separate batch.
   */
  readonly maxURLLength?: number;
  /**
   * Maximum number of procedure calls grouped into a single HTTP batch request.
   */
  readonly maxItems?: number;
}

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
   * Optional hook returning the active request correlation ID (e.g. `getRequestId` from
   * `@stardustsorcery/nestjs-lib-appcore`). Sanitized via `sanitizeRequestId` and injected
   * as `x-request-id` unless `headers` already specifies `x-request-id` (case-insensitive).
   */
  readonly resolveRequestId?: () => string | undefined;
  /**
   * When `true`, generates a fresh UUID v4 `x-request-id` via `generateRequestId()` whenever
   * `resolveRequestId` is omitted or returns `undefined` / an invalid value (useful for cron/CLI tasks).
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

interface ValidatedBatchConfig {
  readonly enabled: boolean;
  readonly maxURLLength?: number;
  readonly maxItems?: number;
}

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

function defineHeaderEntry(
  target: Record<string, string | string[] | undefined>,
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

function isHeadersIterable(
  headers: HTTPHeaders,
): headers is {[Symbol.iterator](): IterableIterator<[string, string]>} {
  return (
    Symbol.iterator in headers && typeof headers[Symbol.iterator] === 'function'
  );
}

function mergeCorrelationHeader(
  baseHeaders: HTTPHeaders | undefined,
  requestId: string | undefined,
): HTTPHeaders {
  if (requestId === undefined) {
    if (baseHeaders === undefined) {
      return {};
    }
    if (isHeadersIterable(baseHeaders)) {
      return baseHeaders;
    }
    const sanitizedCopy: Record<string, string | string[] | undefined> = {};
    for (const [key, value] of Object.entries(baseHeaders)) {
      if (value !== undefined) {
        defineHeaderEntry(sanitizedCopy, key, value);
      }
    }
    return sanitizedCopy;
  }

  if (baseHeaders === undefined) {
    return {[REQUEST_ID_HEADER]: requestId};
  }

  const merged: Record<string, string | string[] | undefined> = {};
  let hasExplicitRequestId = false;

  if (isHeadersIterable(baseHeaders)) {
    for (const [key, value] of baseHeaders) {
      if (key.toLowerCase() === REQUEST_ID_HEADER) {
        if (value.trim() !== '') {
          hasExplicitRequestId = true;
        } else {
          continue;
        }
      }
      const existing = Object.prototype.hasOwnProperty.call(merged, key)
        ? merged[key]
        : undefined;
      if (existing === undefined) {
        defineHeaderEntry(merged, key, value);
      } else if (Array.isArray(existing)) {
        defineHeaderEntry(merged, key, [...existing, value]);
      } else {
        defineHeaderEntry(merged, key, [existing, value]);
      }
    }
  } else {
    for (const [key, value] of Object.entries(baseHeaders)) {
      if (value === undefined) {
        continue;
      }
      if (key.toLowerCase() === REQUEST_ID_HEADER) {
        const hasNonEmptyValue = Array.isArray(value)
          ? value.some(item => item.trim() !== '')
          : value.trim() !== '';
        if (hasNonEmptyValue) {
          hasExplicitRequestId = true;
        } else {
          continue;
        }
      }
      defineHeaderEntry(merged, key, value);
    }
  }

  if (!hasExplicitRequestId) {
    defineHeaderEntry(merged, REQUEST_ID_HEADER, requestId);
  }

  return merged;
}

function validateEndpointUrl(url: string | URL): string | URL {
  if (url instanceof URL) {
    return url;
  }
  if (typeof url !== 'string' || url.trim() === '') {
    throw new RangeError(
      'createNestTrpcClient requires "url" to be a non-empty URL string or URL instance.',
    );
  }
  return url.trim();
}

function validateBatchConfig(
  batch: boolean | TrpcBatchOptions | undefined,
): ValidatedBatchConfig {
  if (batch === undefined || batch === false) {
    return {enabled: false};
  }
  if (batch === true) {
    return {enabled: true};
  }
  const rawBatch: unknown = batch;
  if (
    typeof rawBatch !== 'object' ||
    rawBatch === null ||
    Array.isArray(rawBatch)
  ) {
    throw new RangeError(
      'createNestTrpcClient "batch" must be a boolean or TrpcBatchOptions object.',
    );
  }

  if (
    batch.maxItems !== undefined &&
    (!Number.isInteger(batch.maxItems) || batch.maxItems < 1)
  ) {
    throw new RangeError(
      `createNestTrpcClient batch "maxItems" must be a positive integer, received ${String(batch.maxItems)}.`,
    );
  }

  if (
    batch.maxURLLength !== undefined &&
    (!Number.isInteger(batch.maxURLLength) || batch.maxURLLength < 1)
  ) {
    throw new RangeError(
      `createNestTrpcClient batch "maxURLLength" must be a positive integer, received ${String(batch.maxURLLength)}.`,
    );
  }

  return {
    enabled: true,
    ...(batch.maxURLLength !== undefined
      ? {maxURLLength: batch.maxURLLength}
      : {}),
    ...(batch.maxItems !== undefined ? {maxItems: batch.maxItems} : {}),
  };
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

  validateEndpointUrl(options.url);
  validateBatchConfig(options.batch);
}

/**
 * Creates a typed `@trpc/client` v11 {@link TRPCClient} configured for NestJS / Node.js services:
 * - defaults to unbatched `httpLink` (`batch: false`) to isolate concurrent incoming requests & `AsyncLocalStorage` headers,
 * - propagates `x-request-id` correlation headers via `resolveRequestId` / `generateFallbackRequestId` without overwriting explicit headers,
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

  const validatedUrl = validateEndpointUrl(options.url);
  const batchConfig = validateBatchConfig(options.batch);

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

  const resolveOutboundHeaders = async (
    operations: readonly [Operation, ...Operation[]],
  ): Promise<HTTPHeaders> => {
    const baseHeaders =
      typeof options.headers === 'function'
        ? await options.headers({operations})
        : options.headers;
    const requestId =
      sanitizeRequestId(options.resolveRequestId?.()) ??
      (options.generateFallbackRequestId === true
        ? generateRequestId()
        : undefined);
    return mergeCorrelationHeader(baseHeaders, requestId);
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
