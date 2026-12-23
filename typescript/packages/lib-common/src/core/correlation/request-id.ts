import {isValidSpanId, isValidTraceId} from '../logging/serialize.js';
import type {TraceContext} from '../logging/types.js';

/**
 * Canonical lowercase HTTP / RPC header name carrying the request correlation ID.
 */
export const REQUEST_ID_HEADER = 'x-request-id' as const;

/**
 * Canonical lowercase W3C Trace Context header name.
 */
export const TRACEPARENT_HEADER = 'traceparent' as const;

/**
 * Default maximum allowed character length for an inbound request ID.
 */
export const DEFAULT_MAX_REQUEST_ID_LENGTH = 128 as const;

const SAFE_REQUEST_ID_CHARSET_PATTERN = /^[A-Za-z0-9._:-]+$/;
const W3C_TRACEPARENT_PATTERN =
  /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})(?:-(.+))?$/;

interface GlobalWithOptionalCrypto {
  readonly crypto?: {
    readonly randomUUID?: () => string;
  };
}

/**
 * Transport-agnostic per-request / per-execution correlation context.
 */
export interface RequestContext {
  readonly requestId: string;
  readonly trace?: TraceContext;
}

export interface ResolveRequestIdOptions {
  readonly maxLength?: number;
  readonly generate?: () => string;
}

function assertValidMaxLength(maxLength: number): void {
  if (!Number.isInteger(maxLength) || maxLength < 1) {
    throw new RangeError(
      `maxLength must be a positive integer, received ${String(maxLength)}.`,
    );
  }
}

function hasAsciiControlCharacter(
  value: string,
  allowHorizontalTab = false,
): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (allowHorizontalTab && code === 0x09) {
      continue;
    }
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether `value` is a safe, bounded request correlation ID (`^[A-Za-z0-9._:-]{1,maxLength}$`).
 */
export function isValidRequestId(
  value: string,
  maxLength: number = DEFAULT_MAX_REQUEST_ID_LENGTH,
): boolean {
  assertValidMaxLength(maxLength);
  return (
    value.length >= 1 &&
    value.length <= maxLength &&
    SAFE_REQUEST_ID_CHARSET_PATTERN.test(value)
  );
}

/**
 * Extracts and validates an untrusted inbound request ID header value.
 */
export function sanitizeRequestId(
  raw: string | readonly string[] | null | undefined,
  maxLength: number = DEFAULT_MAX_REQUEST_ID_LENGTH,
): string | undefined {
  assertValidMaxLength(maxLength);
  if (raw === undefined || raw === null) {
    return undefined;
  }

  const first = typeof raw === 'string' ? raw : raw[0];
  if (typeof first !== 'string' || hasAsciiControlCharacter(first)) {
    return undefined;
  }

  const trimmed = first.trim();
  return isValidRequestId(trimmed, maxLength) ? trimmed : undefined;
}

/**
 * Generates a fresh UUID v4 correlation ID using `globalThis.crypto.randomUUID()`.
 */
export function generateRequestId(): string {
  const webCrypto = (globalThis as GlobalWithOptionalCrypto).crypto;
  const randomUUID = webCrypto?.randomUUID;
  if (typeof randomUUID !== 'function') {
    throw new Error(
      'globalThis.crypto.randomUUID is unavailable in the current runtime.',
    );
  }
  return randomUUID.call(webCrypto);
}

/**
 * Resolves a safe request correlation ID from an inbound header candidate, falling back to
 * `generateRequestId()` (or `options.generate`) when absent or malformed.
 */
export function resolveRequestId(
  raw?: string | readonly string[] | null,
  options?: ResolveRequestIdOptions,
): string {
  const maxLength = options?.maxLength ?? DEFAULT_MAX_REQUEST_ID_LENGTH;
  const sanitized = sanitizeRequestId(raw, maxLength);
  if (sanitized !== undefined) {
    return sanitized;
  }

  const generated = (options?.generate ?? generateRequestId)();
  if (
    typeof generated !== 'string' ||
    !isValidRequestId(generated, maxLength)
  ) {
    throw new RangeError(
      'Generated requestId does not satisfy isValidRequestId constraints.',
    );
  }
  return generated;
}

/**
 * Pure W3C Trace Context Level 1 `traceparent` header parser.
 *
 * Validates `version` (`00`..`fe`; `ff` rejected; `00` rejects extra trailing fields),
 * lowercase non-zero 32-hex `traceId`, lowercase non-zero 16-hex `spanId`, and 2-hex `traceFlags`.
 * Returns a frozen {@link TraceContext} on valid input or `undefined` when absent or malformed.
 */
export function parseW3cTraceparent(
  header: string | readonly string[] | null | undefined,
): TraceContext | undefined {
  if (header === undefined || header === null) {
    return undefined;
  }

  let candidate: string | undefined;
  if (typeof header === 'string') {
    candidate = header;
  } else if (header.length === 1 && typeof header[0] === 'string') {
    candidate = header[0];
  } else {
    return undefined;
  }

  if (hasAsciiControlCharacter(candidate, true)) {
    return undefined;
  }

  const trimmed = candidate.replace(/^[ \t]+|[ \t]+$/g, '');
  const match = W3C_TRACEPARENT_PATTERN.exec(trimmed);
  if (match === null) {
    return undefined;
  }

  const version = match[1];
  const traceId = match[2];
  const spanId = match[3];
  const flagsHex = match[4];
  const trailing = match[5];

  if (
    version === undefined ||
    traceId === undefined ||
    spanId === undefined ||
    flagsHex === undefined ||
    version === 'ff'
  ) {
    return undefined;
  }

  if (version === '00' && trailing !== undefined) {
    return undefined;
  }

  if (trailing !== undefined && /[ \t]/.test(trailing)) {
    return undefined;
  }

  if (!isValidTraceId(traceId) || !isValidSpanId(spanId)) {
    return undefined;
  }

  const traceFlags = Number.parseInt(flagsHex, 16);
  return Object.freeze({
    traceId,
    spanId,
    traceFlags,
  });
}
