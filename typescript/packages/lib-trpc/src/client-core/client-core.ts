import {REQUEST_ID_HEADER} from '@stardustsorcery/lib-common';

/**
 * Optional limits when outbound HTTP batching (`httpBatchLink`) is enabled.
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
 * Validated outbound HTTP batch configuration normalized by {@link validateTrpcBatchOptions}.
 */
export interface ValidatedTrpcBatchConfig {
  readonly enabled: boolean;
  readonly maxURLLength?: number;
  readonly maxItems?: number;
}

/**
 * `@trpc/client`-free structural representation of outbound HTTP headers
 * (compatible with plain header records, Web `Headers`, and `[name, value][]` iterables).
 */
export type TrpcRawHeadersInput =
  | Readonly<Record<string, string | readonly string[] | undefined>>
  | Iterable<readonly [string, string]>;

function defineHeaderProperty(
  target: Record<string, string | string[]>,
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
  headers: TrpcRawHeadersInput,
): headers is Iterable<readonly [string, string]> {
  return (
    Symbol.iterator in headers &&
    typeof (headers as {[Symbol.iterator]?: unknown})[Symbol.iterator] ===
      'function'
  );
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

/**
 * Ambient-type-free structural match for a WHATWG `URL` instance
 * (compiles cleanly under pure `"lib": ["ES2023"]`, `"types": []`).
 */
export interface TrpcUrlObjectLike {
  readonly href: string;
  readonly protocol: string;
}

interface GlobalWithOptionalUrlCtor {
  readonly URL?: abstract new (...args: never[]) => TrpcUrlObjectLike;
}

/**
 * Validates and trims an outbound tRPC HTTP endpoint URL (`string` or WHATWG `URL` instance),
 * throwing {@link RangeError} on empty or whitespace-only strings.
 */
export function validateTrpcClientUrl<TUrl extends string | TrpcUrlObjectLike>(
  url: TUrl,
  callerLabel = 'tRPC client',
): TUrl {
  const rawUrl: unknown = url;
  if (typeof rawUrl === 'object' && rawUrl !== null) {
    const urlCtor = (globalThis as GlobalWithOptionalUrlCtor).URL;
    const candidate = rawUrl as Partial<TrpcUrlObjectLike>;
    if (
      (typeof urlCtor === 'function' && rawUrl instanceof urlCtor) ||
      (typeof candidate.href === 'string' &&
        candidate.href.trim() !== '' &&
        typeof candidate.protocol === 'string')
    ) {
      return url;
    }
  }
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') {
    throw new RangeError(
      `${callerLabel} requires "url" to be a non-empty URL string or URL instance.`,
    );
  }
  return rawUrl.trim() as TUrl;
}

/**
 * Validates outbound HTTP batch options (`boolean` or {@link TrpcBatchOptions}),
 * throwing {@link RangeError} on non-boolean / non-object inputs or non-positive integer limits.
 */
export function validateTrpcBatchOptions(
  batch: boolean | TrpcBatchOptions | undefined,
  defaultEnabled = false,
  callerLabel = 'tRPC client',
): ValidatedTrpcBatchConfig {
  if (batch === undefined) {
    return {enabled: defaultEnabled};
  }
  if (typeof batch === 'boolean') {
    return {enabled: batch};
  }

  const rawBatch: unknown = batch;
  if (
    typeof rawBatch !== 'object' ||
    rawBatch === null ||
    Array.isArray(rawBatch)
  ) {
    throw new RangeError(
      `${callerLabel} "batch" must be a boolean or TrpcBatchOptions object.`,
    );
  }

  if (
    batch.maxItems !== undefined &&
    (!Number.isInteger(batch.maxItems) || batch.maxItems < 1)
  ) {
    throw new RangeError(
      `${callerLabel} batch "maxItems" must be a positive integer, received ${String(batch.maxItems)}.`,
    );
  }

  if (
    batch.maxURLLength !== undefined &&
    (!Number.isInteger(batch.maxURLLength) || batch.maxURLLength < 1)
  ) {
    throw new RangeError(
      `${callerLabel} batch "maxURLLength" must be a positive integer, received ${String(batch.maxURLLength)}.`,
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
 * Normalizes outbound HTTP headers into a prototype-safe plain record and injects `x-request-id`
 * whenever `baseHeaders` does not already contain a non-empty `x-request-id` header (case-insensitive)
 * and `requestIdOrResolver` resolves to a defined correlation ID string.
 */
export function mergeTrpcCorrelationHeaders(
  baseHeaders: TrpcRawHeadersInput | undefined,
  requestIdOrResolver: string | (() => string | undefined) | undefined,
): Record<string, string | string[]> {
  const merged: Record<string, string | string[]> = {};
  let hasExplicitRequestId = false;
  const emptyRequestIdKeys: string[] = [];

  if (baseHeaders !== undefined) {
    if (isHeadersIterable(baseHeaders)) {
      for (const [key, value] of baseHeaders) {
        if (key.toLowerCase() === REQUEST_ID_HEADER) {
          if (hasNonEmptyHeaderValue(value)) {
            hasExplicitRequestId = true;
          } else {
            emptyRequestIdKeys.push(key);
          }
        }
        const existing = Object.prototype.hasOwnProperty.call(merged, key)
          ? merged[key]
          : undefined;
        if (existing === undefined) {
          defineHeaderProperty(merged, key, value);
        } else if (Array.isArray(existing)) {
          defineHeaderProperty(merged, key, [...existing, value]);
        } else {
          defineHeaderProperty(merged, key, [existing, value]);
        }
      }
    } else {
      for (const [key, value] of Object.entries(baseHeaders)) {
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
        if (typeof value === 'string') {
          defineHeaderProperty(merged, key, value);
        } else if (Array.isArray(value)) {
          const items = (value as readonly unknown[]).filter(
            (item): item is string => typeof item === 'string',
          );
          defineHeaderProperty(merged, key, items);
        }
      }
    }
  }

  if (!hasExplicitRequestId) {
    const resolvedRequestId =
      typeof requestIdOrResolver === 'function'
        ? requestIdOrResolver()
        : requestIdOrResolver;
    if (resolvedRequestId !== undefined) {
      for (const emptyKey of emptyRequestIdKeys) {
        Reflect.deleteProperty(merged, emptyKey);
      }
      defineHeaderProperty(merged, REQUEST_ID_HEADER, resolvedRequestId);
    }
  }

  return merged;
}
