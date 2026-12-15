/**
 * Canonical lowercase HTTP / RPC header name carrying the request correlation ID.
 */
export const REQUEST_ID_HEADER = 'x-request-id' as const;

/**
 * Default maximum allowed character length for an inbound request ID.
 */
export const DEFAULT_MAX_REQUEST_ID_LENGTH = 128 as const;

const SAFE_REQUEST_ID_CHARSET_PATTERN = /^[A-Za-z0-9._:-]+$/;

interface GlobalWithOptionalCrypto {
  readonly crypto?: {
    readonly randomUUID?: () => string;
  };
}

/**
 * Transport-agnostic per-request correlation context.
 */
export interface RequestContext {
  readonly requestId: string;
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

function hasAsciiControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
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
