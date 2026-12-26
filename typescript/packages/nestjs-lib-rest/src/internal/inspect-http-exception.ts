import {HttpException, NotFoundException} from '@nestjs/common';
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

export interface InspectHttpExceptionOptions {
  readonly validationMessage?: string;
}

export interface InspectedHttpException {
  readonly status: number;
  readonly expose: boolean;
  readonly code?: string;
  readonly detail?: string;
  readonly issues?: readonly ValidationIssue[];
  readonly retryAfterSeconds?: number;
}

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

export function isHealthCheckPayload(value: unknown): boolean {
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
 * Structural check for a `503 ServiceUnavailableException` carrying a Kubernetes / Terminus
 * health-check payload (`{ status: 'ok' | 'error' | 'shutting_down', details: {...} }`)
 * so REST exception filters never rewrite health-check JSON responses.
 */
export function isHealthCheckException(
  exception: unknown,
): exception is HttpException {
  return (
    exception instanceof HttpException &&
    exception.getStatus() === 503 &&
    isHealthCheckPayload(exception.getResponse())
  );
}
