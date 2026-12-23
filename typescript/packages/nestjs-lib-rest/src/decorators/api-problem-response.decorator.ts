import {
  ApiResponse,
  getSchemaPath,
  type ApiResponseCommonMetadata,
} from '@nestjs/swagger';
import {getHttpStatusTitle} from '../problem-details/problem-details.mapper.js';
import {PROBLEM_JSON_CONTENT_TYPE} from '../problem-details/problem-details.types.js';
import {
  PROBLEM_DETAILS_SCHEMA_NAME,
  VALIDATION_PROBLEM_DETAILS_SCHEMA_NAME,
} from '../swagger/zod-openapi.js';

/**
 * Options for {@link ApiProblemResponse}.
 */
export interface ApiProblemResponseOptions {
  /** HTTP error status code (e.g. `400`, `401`, `403`, `404`, `409`, `422`, `429`, `500`, `503`) or status range. */
  readonly status: number | 'default' | '4XX' | '5XX';
  /** Human-readable response description (defaults to canonical RFC 9110 HTTP status title for numeric statuses). */
  readonly description?: string;
  /**
   * Whether to reference `ValidationProblemDetails` (including `errors: ValidationIssue[]`)
   * instead of base `ProblemDetails`.
   *
   * @default false
   */
  readonly validation?: boolean;
  /** Optional OpenAPI response headers metadata (e.g. `Retry-After`, `WWW-Authenticate`, `Allow`). */
  readonly headers?: ApiResponseCommonMetadata['headers'];
}

/**
 * Documents an RFC 9457 `application/problem+json` error response on a NestJS controller method or class,
 * referencing the shared `ProblemDetails` (or `ValidationProblemDetails`) OpenAPI component schema.
 */
export function ApiProblemResponse(
  options: ApiProblemResponseOptions,
): MethodDecorator & ClassDecorator {
  const description =
    options.description ??
    (typeof options.status === 'number'
      ? getHttpStatusTitle(options.status)
      : 'Problem Details error response');

  const schemaName = options.validation
    ? VALIDATION_PROBLEM_DETAILS_SCHEMA_NAME
    : PROBLEM_DETAILS_SCHEMA_NAME;

  return ApiResponse({
    status: options.status,
    description,
    ...(options.headers !== undefined ? {headers: options.headers} : {}),
    content: {
      [PROBLEM_JSON_CONTENT_TYPE]: {
        schema: {
          $ref: getSchemaPath(schemaName),
        },
      },
    },
  });
}
