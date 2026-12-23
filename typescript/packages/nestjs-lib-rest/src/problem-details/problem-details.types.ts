import type {ValidationIssue} from '@stardustsorcery/lib-common';
import type {RestHttpRequestLike} from '../internal/http-correlation-fallback.js';

export type {RestHttpRequestLike};

/**
 * Canonical IANA media type for RFC 9457 Problem Details JSON documents.
 */
export const PROBLEM_JSON_CONTENT_TYPE = 'application/problem+json' as const;

/**
 * Outbound `Content-Type` header value emitted for RFC 9457 responses.
 */
export const PROBLEM_JSON_MEDIA_TYPE_HEADER =
  'application/problem+json; charset=utf-8' as const;

/**
 * Default RFC 9457 `type` URI indicating the problem has no additional semantics beyond its HTTP status code.
 */
export const DEFAULT_PROBLEM_TYPE = 'about:blank' as const;

/**
 * RFC 9457 Problem Details JSON response payload for REST HTTP APIs.
 */
export interface ProblemDetails {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly detail?: string;
  readonly instance?: string;
  readonly code?: string;
  readonly requestId?: string;
}

/**
 * RFC 9457 Problem Details payload extended with structured field/input validation issues.
 */
export interface ValidationProblemDetails extends ProblemDetails {
  readonly errors: readonly ValidationIssue[];
}

/**
 * Diagnostic context passed to {@link ProblemDetailsErrorHandler} (`onError`) when a REST exception is handled.
 */
export interface ProblemDetailsErrorContext {
  readonly exception: unknown;
  readonly problem: ProblemDetails | ValidationProblemDetails;
  readonly status: number;
  readonly request: RestHttpRequestLike;
  readonly requestId: string | undefined;
}

/**
 * Telemetry / error-observation callback invoked by {@link ProblemDetailsExceptionFilter}.
 */
export type ProblemDetailsErrorHandler = (
  context: ProblemDetailsErrorContext,
) => void;
