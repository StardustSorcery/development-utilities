import {HttpException, NotFoundException} from '@nestjs/common';
import type {HealthCheckResult} from '@nestjs/terminus';
import {
  extractUrlPathname,
  extractValidationIssues,
  freezeValidationIssues,
  type ValidationIssue,
} from '@stardustsorcery/lib-common';

const NEST_AUTO_NOT_FOUND_WITH_QUERY_PATTERN =
  /^(Cannot [A-Z]+ )([^\s?#]+)[?#].*$/;

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeNotFoundDetail(
  exception: HttpException,
  detail: string,
): string {
  if (!(exception instanceof NotFoundException)) {
    return detail;
  }
  const match = NEST_AUTO_NOT_FOUND_WITH_QUERY_PATTERN.exec(detail);
  if (!match) {
    return detail;
  }
  return `${match[1] ?? ''}${extractUrlPathname(match[2])}`;
}

/**
 * Options for {@link inspectHttpException}.
 */
export interface InspectHttpExceptionOptions {
  /**
   * Default client-safe `detail` message used when `response.message` is a `ValidationPipe` `string[]` list.
   *
   * @default 'Request validation failed'
   */
  readonly validationMessage?: string;
}

/**
 * Transport-neutral inspection result extracted from a NestJS {@link HttpException}.
 */
export interface InspectedHttpException {
  /** Normalized HTTP error status code in `400..599` (out-of-range statuses clamp to `500`). */
  readonly status: number;
  /** `true` for `4xx` (`status < 500`), `false` for `5xx` (`status >= 500`). */
  readonly expose: boolean;
  /** Explicit machine-readable error `code` (or `'VALIDATION_FAILED'` when validation issues were extracted). */
  readonly code?: string;
  /** Client-safe `detail` message on `4xx` (with auto-404 query/fragment stripped); omitted on `5xx`. */
  readonly detail?: string;
  /** Normalized frozen `ValidationIssue[]` on `4xx`, if present; omitted on `5xx`. */
  readonly issues?: readonly ValidationIssue[];
  /** Non-negative finite `retryAfterSeconds` from `response.retryAfterSeconds`, if present. */
  readonly retryAfterSeconds?: number;
}

/**
 * Inspects a NestJS {@link HttpException} once for shared REST and tRPC error translation:
 * - clamps status to `400..599` (else `500`) and sets `expose = status < 500`,
 * - suppresses `detail` and `issues` on `5xx`,
 * - normalizes `ValidationPipe` `string[]` messages and `{ errors | issues }` payloads into `ValidationIssue[]`,
 * - strips query strings and fragments from NestJS automatic `Cannot <METHOD> <url>` 404 messages,
 * - extracts optional `code` and non-negative `retryAfterSeconds`.
 */
export function inspectHttpException(
  exception: HttpException,
  options?: InspectHttpExceptionOptions,
): InspectedHttpException {
  const rawStatus = exception.getStatus();
  const status =
    Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus < 600
      ? rawStatus
      : 500;
  const expose = status < 500;
  const response = exception.getResponse();

  if (typeof response === 'string') {
    const trimmed = response.trim();
    return {
      status,
      expose,
      ...(expose && trimmed !== ''
        ? {detail: sanitizeNotFoundDetail(exception, trimmed)}
        : {}),
    };
  }

  if (!isObjectRecord(response)) {
    return {status, expose};
  }

  const explicitCode =
    typeof response.code === 'string' && response.code.trim() !== ''
      ? response.code.trim()
      : undefined;
  const retryAfterSeconds =
    typeof response.retryAfterSeconds === 'number' &&
    Number.isFinite(response.retryAfterSeconds) &&
    response.retryAfterSeconds >= 0
      ? response.retryAfterSeconds
      : undefined;

  if (!expose) {
    return {
      status,
      expose: false,
      ...(explicitCode !== undefined ? {code: explicitCode} : {}),
      ...(retryAfterSeconds !== undefined ? {retryAfterSeconds} : {}),
    };
  }

  if (Array.isArray(response.message)) {
    const messages = response.message.filter(
      (item): item is string => typeof item === 'string' && item.trim() !== '',
    );
    const issues = freezeValidationIssues(
      messages.map(msg => ({message: msg.trim()})),
    );
    return {
      status,
      expose: true,
      code: explicitCode ?? 'VALIDATION_FAILED',
      detail: options?.validationMessage ?? 'Request validation failed',
      ...(issues.length > 0 ? {issues} : {}),
      ...(retryAfterSeconds !== undefined ? {retryAfterSeconds} : {}),
    };
  }

  const extractedIssues =
    extractValidationIssues({issues: response.errors}) ??
    extractValidationIssues({issues: response.issues}) ??
    extractValidationIssues(response) ??
    extractValidationIssues(exception.cause);
  const hasIssues = extractedIssues !== undefined && extractedIssues.length > 0;

  const rawDetail =
    typeof response.detail === 'string' && response.detail.trim() !== ''
      ? response.detail.trim()
      : typeof response.message === 'string' && response.message.trim() !== ''
        ? response.message.trim()
        : undefined;
  const detail =
    rawDetail !== undefined
      ? sanitizeNotFoundDetail(exception, rawDetail)
      : undefined;
  const code = explicitCode ?? (hasIssues ? 'VALIDATION_FAILED' : undefined);

  return {
    status,
    expose: true,
    ...(code !== undefined ? {code} : {}),
    ...(detail !== undefined ? {detail} : {}),
    ...(hasIssues ? {issues: extractedIssues} : {}),
    ...(retryAfterSeconds !== undefined ? {retryAfterSeconds} : {}),
  };
}

/**
 * Checks whether `value` conforms to `@nestjs/terminus`'s `HealthCheckResult` payload shape.
 */
export function isTerminusHealthCheckResult(
  value: unknown,
): value is HealthCheckResult {
  if (!isObjectRecord(value)) {
    return false;
  }
  return (
    (value.status === 'ok' ||
      value.status === 'error' ||
      value.status === 'shutting_down') &&
    isObjectRecord(value.details)
  );
}

/**
 * Detects a `@nestjs/terminus` `503 ServiceUnavailableException` carrying a `HealthCheckResult` body
 * so REST exception filters never rewrite health check JSON responses.
 */
export function isTerminusHealthCheckException(
  exception: unknown,
): exception is HttpException {
  return (
    exception instanceof HttpException &&
    exception.getStatus() === 503 &&
    isTerminusHealthCheckResult(exception.getResponse())
  );
}
