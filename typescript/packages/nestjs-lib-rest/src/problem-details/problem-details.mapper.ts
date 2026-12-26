import {HttpException, HttpStatus} from '@nestjs/common';
import {
  extractValidationIssues,
  freezeValidationIssues,
  isBaseError,
  type ErrorCategory,
  type ValidationIssue,
} from '@stardustsorcery/lib-common';
import {STATUS_CODES} from 'node:http';
import {
  classifyBodyParserError,
  formatRetryAfterHeader,
} from '../internal/body-parser-error.js';
import {inspectHttpException} from '../internal/inspect-http-exception.js';
import {ZodResponseSerializationException} from '../validation/zod-response-serialization.exception.js';
import {ZodValidationException} from '../validation/zod-validation.exception.js';
import {
  DEFAULT_PROBLEM_TYPE,
  type ProblemDetails,
  type ValidationProblemDetails,
} from './problem-details.types.js';

/**
 * Canonical mapping from `@stardustsorcery/lib-common` {@link ErrorCategory} to HTTP status codes.
 */
export const ERROR_CATEGORY_TO_HTTP_STATUS: Readonly<
  Record<ErrorCategory, number>
> = Object.freeze({
  VALIDATION: HttpStatus.BAD_REQUEST,
  UNPROCESSABLE: HttpStatus.UNPROCESSABLE_ENTITY,
  UNAUTHORIZED: HttpStatus.UNAUTHORIZED,
  FORBIDDEN: HttpStatus.FORBIDDEN,
  NOT_FOUND: HttpStatus.NOT_FOUND,
  CONFLICT: HttpStatus.CONFLICT,
  PRECONDITION_FAILED: HttpStatus.PRECONDITION_FAILED,
  RATE_LIMITED: HttpStatus.TOO_MANY_REQUESTS,
  TIMEOUT: HttpStatus.GATEWAY_TIMEOUT,
  UPSTREAM: HttpStatus.BAD_GATEWAY,
  UNAVAILABLE: HttpStatus.SERVICE_UNAVAILABLE,
  INTERNAL: HttpStatus.INTERNAL_SERVER_ERROR,
});

/**
 * Resolves the HTTP status code corresponding to a transport-agnostic {@link ErrorCategory}.
 */
export function errorCategoryToHttpStatus(category: ErrorCategory): number {
  return ERROR_CATEGORY_TO_HTTP_STATUS[category];
}

const DEFAULT_CODE_OVERRIDES: Readonly<Record<number, string>> = Object.freeze({
  422: 'UNPROCESSABLE_CONTENT',
  429: 'RATE_LIMITED',
  500: 'INTERNAL_ERROR',
  502: 'UPSTREAM_ERROR',
  504: 'TIMEOUT',
});

function normalizeProblemStatus(status: number): number {
  return Number.isInteger(status) && status >= 400 && status < 600
    ? status
    : 500;
}

export function getHttpStatusTitle(status: number): string {
  const normalized = normalizeProblemStatus(status);
  if (normalized === 422) {
    return 'Unprocessable Content';
  }
  return (
    STATUS_CODES[normalized] ??
    (normalized >= 500 ? 'Internal Server Error' : 'Bad Request')
  );
}

function getDefaultHttpProblemCode(status: number): string {
  const normalized = normalizeProblemStatus(status);
  const override = DEFAULT_CODE_OVERRIDES[normalized];
  if (override !== undefined) {
    return override;
  }
  const phrase = STATUS_CODES[normalized];
  if (typeof phrase === 'string' && phrase.trim() !== '') {
    return phrase
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  }
  return normalized >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST';
}

function resolveProblemTypeUri(
  typeBaseUri: string | undefined,
  code: string,
): string {
  const trimmedBase = typeBaseUri?.trim();
  if (trimmedBase === undefined || trimmedBase === '') {
    return DEFAULT_PROBLEM_TYPE;
  }
  const slug =
    code
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'problem';
  return `${trimmedBase.replace(/\/+$/, '')}/${slug}`;
}

interface InternalProblemResolution {
  readonly status: number;
  readonly code?: string;
  readonly detail?: string;
  readonly exposeDetail?: boolean;
  readonly errors?: readonly ValidationIssue[];
  readonly retryAfter?: string;
}

function classifyException(exception: unknown): InternalProblemResolution {
  if (exception instanceof ZodResponseSerializationException) {
    return {status: 500, code: 'INTERNAL_ERROR', exposeDetail: false};
  }

  if (exception instanceof ZodValidationException) {
    return {
      status: 400,
      code: exception.code,
      detail: exception.message,
      errors: exception.issues,
    };
  }

  if (isBaseError(exception)) {
    const status = errorCategoryToHttpStatus(exception.category);
    const retryAfter = formatRetryAfterHeader(exception.retryAfterSeconds);

    if (status >= 500) {
      return {
        status,
        code: exception.code,
        ...(exception.expose
          ? {detail: exception.publicMessage, exposeDetail: true}
          : {exposeDetail: false}),
        ...(retryAfter !== undefined ? {retryAfter} : {}),
      };
    }

    const issues =
      exception.issues ??
      (exception.category === 'VALIDATION' ||
      exception.category === 'UNPROCESSABLE'
        ? extractValidationIssues(exception.cause)
        : undefined);

    return {
      status,
      code: exception.code,
      detail: exception.publicMessage,
      ...(issues !== undefined ? {errors: issues} : {}),
      ...(retryAfter !== undefined ? {retryAfter} : {}),
    };
  }

  if (exception instanceof HttpException) {
    const inspected = inspectHttpException(exception);
    const retryAfter = formatRetryAfterHeader(inspected.retryAfterSeconds);
    return {
      status: inspected.status,
      ...(inspected.code !== undefined ? {code: inspected.code} : {}),
      ...(inspected.detail !== undefined ? {detail: inspected.detail} : {}),
      exposeDetail: inspected.expose,
      ...(inspected.issues !== undefined ? {errors: inspected.issues} : {}),
      ...(retryAfter !== undefined ? {retryAfter} : {}),
    };
  }

  const bodyParserError = classifyBodyParserError(exception);
  if (bodyParserError !== undefined) {
    return {
      status: bodyParserError.status,
      code:
        bodyParserError.kind === 'PARSE_ERROR'
          ? 'BAD_REQUEST'
          : bodyParserError.code,
      detail: bodyParserError.detail,
    };
  }

  return {status: 500, code: 'INTERNAL_ERROR', exposeDetail: false};
}

export interface BuildProblemDetailsOptions {
  readonly typeBaseUri?: string | undefined;
  readonly instance?: string | undefined;
  readonly requestId?: string | undefined;
}

export function resolveProblemDetails(
  exception: unknown,
  options: BuildProblemDetailsOptions = {},
): {
  readonly problem: ProblemDetails | ValidationProblemDetails;
  readonly retryAfter: string | undefined;
} {
  const resolved = classifyException(exception);
  const status = normalizeProblemStatus(resolved.status);
  const is5xx = status >= 500;
  const code = resolved.code ?? getDefaultHttpProblemCode(status);
  const title = getHttpStatusTitle(status);
  const type = resolveProblemTypeUri(options.typeBaseUri, code);

  const allowDetail = is5xx
    ? resolved.exposeDetail === true
    : resolved.exposeDetail !== false;
  const detail =
    allowDetail &&
    resolved.detail !== undefined &&
    resolved.detail.trim() !== ''
      ? resolved.detail
      : undefined;

  const errors =
    !is5xx && resolved.errors !== undefined
      ? freezeValidationIssues(resolved.errors)
      : undefined;

  const base: ProblemDetails = {
    type,
    title,
    status,
    ...(detail !== undefined ? {detail} : {}),
    ...(options.instance !== undefined ? {instance: options.instance} : {}),
    code,
    ...(options.requestId !== undefined ? {requestId: options.requestId} : {}),
  };

  const problem: ProblemDetails | ValidationProblemDetails =
    errors !== undefined
      ? Object.freeze({...base, errors})
      : Object.freeze(base);

  return {problem, retryAfter: resolved.retryAfter};
}

/**
 * Maps any thrown exception into a frozen RFC 9457 {@link ProblemDetails} (or {@link ValidationProblemDetails})
 * payload, enforcing `5xx` secret masking by default.
 */
export function buildProblemDetails(
  exception: unknown,
  options: BuildProblemDetailsOptions = {},
): ProblemDetails | ValidationProblemDetails {
  return resolveProblemDetails(exception, options).problem;
}
