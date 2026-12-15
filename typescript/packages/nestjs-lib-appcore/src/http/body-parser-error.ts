/**
 * Normalized categories of Express / `body-parser` / `raw-body` transport errors.
 */
export type BodyParserErrorKind =
  | 'PARSE_ERROR'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'CLIENT_CLOSED_REQUEST';

/**
 * Structured classification of an Express `body-parser` / `raw-body` stream error.
 */
export interface InspectedBodyParserError {
  readonly kind: BodyParserErrorKind;
  readonly status: 400 | 413 | 415 | 499;
  readonly code: BodyParserErrorKind;
  readonly detail: string;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Classifies upstream Express `body-parser` / `raw-body` errors (`400` malformed JSON,
 * `413` oversized payload, `415` unsupported charset/encoding, `499` aborted request stream).
 *
 * Requires canonical `body-parser` `error.type` markers (or `SyntaxError` with `status === 400`)
 * so arbitrary upstream HTTP client errors carrying `.status` are never misclassified as client errors.
 */
export function classifyBodyParserError(
  error: unknown,
): InspectedBodyParserError | undefined {
  if (!isObjectRecord(error)) {
    return undefined;
  }

  const errorType = typeof error.type === 'string' ? error.type : undefined;
  const status =
    typeof error.status === 'number'
      ? error.status
      : typeof error.statusCode === 'number'
        ? error.statusCode
        : undefined;

  if (
    errorType === 'entity.parse.failed' ||
    (error instanceof SyntaxError && status === 400)
  ) {
    return {
      kind: 'PARSE_ERROR',
      status: 400,
      code: 'PARSE_ERROR',
      detail: 'Invalid JSON payload',
    };
  }

  if (errorType === 'entity.too.large') {
    return {
      kind: 'PAYLOAD_TOO_LARGE',
      status: 413,
      code: 'PAYLOAD_TOO_LARGE',
      detail: 'Request payload exceeds the maximum allowed size',
    };
  }

  if (
    errorType === 'charset.unsupported' ||
    errorType === 'encoding.unsupported'
  ) {
    return {
      kind: 'UNSUPPORTED_MEDIA_TYPE',
      status: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      detail: 'Unsupported content encoding or charset',
    };
  }

  if (errorType === 'request.aborted') {
    return {
      kind: 'CLIENT_CLOSED_REQUEST',
      status: 499,
      code: 'CLIENT_CLOSED_REQUEST',
      detail: 'Client closed request',
    };
  }

  return undefined;
}

/**
 * Formats a non-negative `retryAfterSeconds` number into an RFC 9110 `Retry-After` integer delta-seconds header string.
 */
export function formatRetryAfterHeader(
  seconds: number | undefined,
): string | undefined {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return undefined;
  }
  return String(Math.ceil(seconds));
}
