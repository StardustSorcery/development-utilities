import {isBaseError} from '../errors/base.error.js';
import type {
  ActiveLogLevel,
  LogAttributes,
  LogContext,
  LogRecord,
  LogResource,
  LogResourceValue,
  SerializedError,
} from './types.js';

const MAX_ERROR_CAUSE_DEPTH = 5;
const MAX_ATTRIBUTE_DEPTH = 8;

const TRACE_ID_HEX_PATTERN = /^[0-9a-f]{32}$/;
const ZERO_TRACE_ID = '00000000000000000000000000000000';

const SPAN_ID_HEX_PATTERN = /^[0-9a-f]{16}$/;
const ZERO_SPAN_ID = '0000000000000000';

const EMPTY_ATTRIBUTES: Readonly<Record<string, unknown>> = Object.freeze({});
const NORMALIZED_ATTRIBUTES_SET = new WeakSet<object>([EMPTY_ATTRIBUTES]);
const FROZEN_RESOURCES_SET = new WeakSet<object>();

function defineOwnProperty<T>(
  target: Record<string, T>,
  key: string,
  value: T,
): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

type ErrorConstructorWithIsError = ErrorConstructor & {
  readonly isError?: (value: unknown) => value is Error;
};

function isErrorLikeAcrossRealms(value: unknown): value is Error {
  if (value instanceof Error) {
    return true;
  }
  const errorCtor = Error as ErrorConstructorWithIsError;
  if (typeof errorCtor.isError === 'function') {
    return errorCtor.isError(value);
  }
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  if (Symbol.toStringTag in value) {
    return false;
  }
  return Object.prototype.toString.call(value) === '[object Error]';
}

function isDateLikeAcrossRealms(value: object): value is Date {
  return (
    value instanceof Date ||
    (!(Symbol.toStringTag in value) &&
      Object.prototype.toString.call(value) === '[object Date]')
  );
}

function isRegExpLikeAcrossRealms(value: object): value is RegExp {
  return (
    value instanceof RegExp ||
    (!(Symbol.toStringTag in value) &&
      Object.prototype.toString.call(value) === '[object RegExp]')
  );
}

function resolveErrorTypeName(err: Error): string {
  const rawName = typeof err.name === 'string' ? err.name.trim() : '';
  const ctor = (err as {readonly constructor?: unknown}).constructor;
  const ctorName =
    typeof ctor === 'function' && typeof ctor.name === 'string'
      ? ctor.name.trim()
      : '';

  if (rawName !== '' && rawName !== 'Error') {
    return rawName;
  }
  if (ctorName !== '' && ctorName !== 'Error' && ctorName !== 'Object') {
    return ctorName;
  }
  return rawName !== '' ? rawName : 'Error';
}

function serializeErrorInternal(
  error: unknown,
  seen: WeakSet<object>,
  depth: number,
): SerializedError {
  if (isErrorLikeAcrossRealms(error)) {
    const type = resolveErrorTypeName(error);
    const message =
      typeof error.message === 'string' ? error.message : String(error.message);
    const stack =
      typeof error.stack === 'string' && error.stack.trim() !== ''
        ? error.stack
        : undefined;

    const baseErr = isBaseError(error) ? error : undefined;
    const rawCode =
      baseErr !== undefined
        ? baseErr.code
        : (error as {readonly code?: unknown}).code;
    const code =
      typeof rawCode === 'string' && rawCode.trim() !== ''
        ? rawCode
        : undefined;

    let cause: SerializedError | undefined;
    if (depth < MAX_ERROR_CAUSE_DEPTH) {
      const rawCause = error.cause;
      if (rawCause !== undefined && rawCause !== null) {
        if (typeof rawCause === 'object') {
          if (!seen.has(rawCause)) {
            seen.add(rawCause);
            try {
              cause = serializeErrorInternal(rawCause, seen, depth + 1);
            } finally {
              seen.delete(rawCause);
            }
          }
        } else {
          cause = serializeErrorInternal(rawCause, seen, depth + 1);
        }
      }
    }

    return Object.freeze({
      type,
      message,
      ...(stack !== undefined ? {stack} : {}),
      ...(code !== undefined ? {code} : {}),
      ...(baseErr !== undefined
        ? {category: baseErr.category, retryable: baseErr.retryable}
        : {}),
      ...(cause !== undefined ? {cause} : {}),
    });
  }

  if (typeof error === 'object' && error !== null) {
    const obj = error as Record<string, unknown>;
    const rawName = typeof obj.name === 'string' ? obj.name.trim() : '';
    const ctor = (error as {readonly constructor?: unknown}).constructor;
    const ctorName =
      typeof ctor === 'function' && typeof ctor.name === 'string'
        ? ctor.name.trim()
        : '';
    const type =
      rawName !== ''
        ? rawName
        : ctorName !== '' && ctorName !== 'Object'
          ? ctorName
          : 'NonErrorException';

    let message: string;
    if (typeof obj.message === 'string') {
      message = obj.message;
    } else {
      const normalized = normalizeAttributeValue(error, new WeakSet(), 0);
      message = JSON.stringify(normalized);
    }

    const stack =
      typeof obj.stack === 'string' && obj.stack.trim() !== ''
        ? obj.stack
        : undefined;
    const code =
      typeof obj.code === 'string' && obj.code.trim() !== ''
        ? obj.code
        : undefined;

    let cause: SerializedError | undefined;
    if (depth < MAX_ERROR_CAUSE_DEPTH) {
      const rawCause = obj.cause;
      if (rawCause !== undefined && rawCause !== null) {
        if (typeof rawCause === 'object') {
          if (!seen.has(rawCause)) {
            seen.add(rawCause);
            try {
              cause = serializeErrorInternal(rawCause, seen, depth + 1);
            } finally {
              seen.delete(rawCause);
            }
          }
        } else {
          cause = serializeErrorInternal(rawCause, seen, depth + 1);
        }
      }
    }

    return Object.freeze({
      type,
      message,
      ...(stack !== undefined ? {stack} : {}),
      ...(code !== undefined ? {code} : {}),
      ...(cause !== undefined ? {cause} : {}),
    });
  }

  return Object.freeze({
    type: 'NonErrorException',
    message: typeof error === 'string' ? error : String(error),
  });
}

/**
 * Serializes an `Error`, {@link BaseError}, or arbitrary thrown value into an immutable,
 * JSON-safe {@link SerializedError} with bounded, cycle-safe `cause` traversal.
 */
export function serializeError(error: unknown): SerializedError {
  const seen = new WeakSet<object>();
  if (typeof error === 'object' && error !== null) {
    seen.add(error);
  }
  return serializeErrorInternal(error, seen, 0);
}

/**
 * Formats a {@link SerializedError} (including nested `cause` chain) into a multi-line diagnostic stacktrace string.
 */
export function formatSerializedErrorStack(error: SerializedError): string {
  const lines: string[] = [error.stack ?? `${error.type}: ${error.message}`];
  const seen = new WeakSet<SerializedError>([error]);
  let current = error.cause;
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    lines.push(
      `Caused by: ${current.stack ?? `${current.type}: ${current.message}`}`,
    );
    current = current.cause;
  }
  return lines.join('\n');
}

/**
 * Validates a W3C Trace Context `trace-id` (`32` lowercase hex chars, not all zeros).
 */
export function isValidTraceId(value: string): boolean {
  return TRACE_ID_HEX_PATTERN.test(value) && value !== ZERO_TRACE_ID;
}

/**
 * Validates a W3C Trace Context `span-id` (`16` lowercase hex chars, not all zeros).
 */
export function isValidSpanId(value: string): boolean {
  return SPAN_ID_HEX_PATTERN.test(value) && value !== ZERO_SPAN_ID;
}

/**
 * Validates an 8-bit W3C Trace Context `trace-flags` integer (`0..255`).
 */
export function isValidTraceFlags(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= 255;
}

function normalizeAttributeValue(
  value: unknown,
  seen: WeakSet<object>,
  depth: number,
): unknown {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : String(value);
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value === 'symbol') {
    return value.toString();
  }
  if (typeof value === 'function') {
    return value.name !== ''
      ? `[Function: ${value.name}]`
      : '[Function (anonymous)]';
  }
  if (typeof value !== 'object') {
    return undefined;
  }

  if (isDateLikeAcrossRealms(value)) {
    const time = value.getTime();
    return Number.isNaN(time) ? 'Invalid Date' : value.toISOString();
  }
  if (isRegExpLikeAcrossRealms(value)) {
    return value.toString();
  }
  if (isErrorLikeAcrossRealms(value)) {
    return serializeError(value);
  }
  if (seen.has(value)) {
    return '[Circular]';
  }
  if (depth >= MAX_ATTRIBUTE_DEPTH) {
    return '[MaxDepth]';
  }

  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return Object.freeze(
        value.map(item =>
          item === undefined
            ? null
            : normalizeAttributeValue(item, seen, depth + 1),
        ),
      );
    }

    if (value instanceof Set) {
      return Object.freeze(
        Array.from(value, item =>
          item === undefined
            ? null
            : normalizeAttributeValue(item, seen, depth + 1),
        ),
      );
    }

    if (value instanceof Map) {
      const mapOut: Record<string, unknown> = {};
      for (const [k, v] of value.entries()) {
        if (v === undefined) {
          continue;
        }
        defineOwnProperty(
          mapOut,
          String(k),
          normalizeAttributeValue(v, seen, depth + 1),
        );
      }
      return Object.freeze(mapOut);
    }

    const recordOut: Record<string, unknown> = {};
    for (const [key, entryValue] of Object.entries(value)) {
      if (entryValue === undefined) {
        continue;
      }
      defineOwnProperty(
        recordOut,
        key,
        normalizeAttributeValue(entryValue, seen, depth + 1),
      );
    }
    return Object.freeze(recordOut);
  } finally {
    seen.delete(value);
  }
}

/**
 * Deeply normalizes and freezes structured log attributes so `JSON.stringify` never throws
 * (handling `undefined`, `BigInt`, non-finite numbers, `Date`, `Error`, symbols, functions, and circular references).
 */
export function normalizeLogAttributes(
  attributes?: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  if (attributes === undefined) {
    return EMPTY_ATTRIBUTES;
  }
  if (NORMALIZED_ATTRIBUTES_SET.has(attributes)) {
    return attributes;
  }

  const seen = new WeakSet<object>();
  seen.add(attributes);
  const out: Record<string, unknown> = {};
  let hasEntries = false;

  try {
    for (const [key, rawValue] of Object.entries(attributes)) {
      if (rawValue === undefined) {
        continue;
      }
      defineOwnProperty(out, key, normalizeAttributeValue(rawValue, seen, 0));
      hasEntries = true;
    }
  } finally {
    seen.delete(attributes);
  }

  if (!hasEntries) {
    return EMPTY_ATTRIBUTES;
  }
  const frozen = Object.freeze(out);
  NORMALIZED_ATTRIBUTES_SET.add(frozen);
  return frozen;
}

/**
 * Formats an epoch-millisecond timestamp into an ISO-8601 UTC string, falling back to Unix epoch `0` when non-finite.
 */
export function formatIsoTimestamp(epochMs: number): string {
  const date = new Date(epochMs);
  return Number.isNaN(date.getTime())
    ? new Date(0).toISOString()
    : date.toISOString();
}

/**
 * Serializes a JSON-safe value into a single-line JSON string escaping U+2028 and U+2029 line separators.
 */
export function stringifySingleLineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Defensively clones and freezes an OpenTelemetry {@link LogResource}, returning `undefined` when empty.
 */
export function freezeLogResource(
  resource?: LogResource,
): LogResource | undefined {
  if (resource === undefined) {
    return undefined;
  }
  if (FROZEN_RESOURCES_SET.has(resource)) {
    return resource;
  }
  const out: Record<string, LogResourceValue> = {};
  let hasKeys = false;
  for (const [key, value] of Object.entries(resource)) {
    const frozenVal = Array.isArray(value)
      ? (Object.freeze(
          (value as readonly (string | number | boolean)[]).slice(),
        ) as LogResourceValue)
      : value;
    defineOwnProperty(out, key, frozenVal);
    hasKeys = true;
  }
  if (!hasKeys) {
    return undefined;
  }
  const frozen = Object.freeze(out);
  FROZEN_RESOURCES_SET.add(frozen);
  return frozen;
}

export interface BuildLogRecordOptions {
  readonly level: ActiveLogLevel;
  readonly message: string;
  readonly timestamp?: number;
  readonly context?: LogContext;
  readonly bindings?: LogAttributes;
  readonly attributes?: LogAttributes;
  readonly resource?: LogResource;
}

/**
 * Builds an immutable, fully normalized {@link LogRecord} applying DRY attribute merging,
 * `Error` / `BaseError` extraction, and W3C Trace Context promotion.
 */
export function buildLogRecord(options: BuildLogRecordOptions): LogRecord {
  const timestamp = options.timestamp ?? Date.now();
  const contextTrace = options.context?.trace;

  let traceId =
    contextTrace !== undefined && isValidTraceId(contextTrace.traceId)
      ? contextTrace.traceId
      : undefined;
  let spanId =
    contextTrace?.spanId !== undefined && isValidSpanId(contextTrace.spanId)
      ? contextTrace.spanId
      : undefined;
  let traceFlags =
    contextTrace?.traceFlags !== undefined &&
    isValidTraceFlags(contextTrace.traceFlags)
      ? contextTrace.traceFlags
      : undefined;

  const hasAnyAttributes =
    options.context?.attributes !== undefined ||
    options.bindings !== undefined ||
    options.attributes !== undefined;

  let serializedError: SerializedError | undefined;
  let normalizedAttributes: Readonly<Record<string, unknown>> =
    EMPTY_ATTRIBUTES;

  if (hasAnyAttributes) {
    const mergedRaw: Record<string, unknown> = {
      ...options.context?.attributes,
      ...options.bindings,
      ...options.attributes,
    };

    if ('error' in mergedRaw) {
      const rawError = mergedRaw.error;
      delete mergedRaw.error;
      if (rawError !== undefined && rawError !== null) {
        serializedError = serializeError(rawError);
      }
    }

    if (
      typeof mergedRaw.traceId === 'string' &&
      isValidTraceId(mergedRaw.traceId)
    ) {
      traceId = mergedRaw.traceId;
      delete mergedRaw.traceId;
    }

    if (
      typeof mergedRaw.spanId === 'string' &&
      isValidSpanId(mergedRaw.spanId)
    ) {
      spanId = mergedRaw.spanId;
      delete mergedRaw.spanId;
    }

    if (
      typeof mergedRaw.traceFlags === 'number' &&
      isValidTraceFlags(mergedRaw.traceFlags)
    ) {
      traceFlags = mergedRaw.traceFlags;
      delete mergedRaw.traceFlags;
    }

    normalizedAttributes = normalizeLogAttributes(mergedRaw);
  }

  const frozenResource = freezeLogResource(options.resource);

  return Object.freeze({
    timestamp,
    level: options.level,
    message: options.message,
    attributes: normalizedAttributes,
    ...(serializedError !== undefined ? {error: serializedError} : {}),
    ...(frozenResource !== undefined ? {resource: frozenResource} : {}),
    ...(traceId !== undefined ? {traceId} : {}),
    ...(spanId !== undefined ? {spanId} : {}),
    ...(traceFlags !== undefined ? {traceFlags} : {}),
  });
}
