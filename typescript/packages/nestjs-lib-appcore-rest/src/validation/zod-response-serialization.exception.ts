import {HttpStatus} from '@nestjs/common';
import {
  extractValidationIssues,
  type ValidationIssue,
} from '@stardustsorcery/lib-common';
import type {ZodError} from 'zod';

/**
 * Internal server exception thrown by {@link ZodResponseInterceptor} when a controller's
 * return value violates its declared `@ZodResponse` schema.
 *
 * Extends standard `Error` (not `HttpException`) so both {@link ProblemDetailsExceptionFilter}
 * and NestJS's built-in `BaseExceptionFilter` fail closed with `500 Internal Server Error`
 * without leaking internal field names or validation details to external clients.
 */
export class ZodResponseSerializationException extends Error {
  override readonly name = 'ZodResponseSerializationException';

  /** HTTP status code of the outgoing response that failed contract validation. */
  readonly status: number;

  /**
   * Internal validation issues captured for server-side logging/telemetry only.
   * Must never be serialized into client HTTP responses.
   */
  readonly issues: readonly ValidationIssue[];

  constructor(zodError: ZodError, status: number = HttpStatus.OK) {
    super(
      `Response payload failed Zod schema validation for HTTP status ${String(status)}`,
      {cause: zodError},
    );
    Object.setPrototypeOf(this, new.target.prototype);

    this.status = status;
    this.issues = extractValidationIssues(zodError) ?? Object.freeze([]);
  }
}
