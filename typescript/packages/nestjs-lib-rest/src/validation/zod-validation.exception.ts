import {BadRequestException} from '@nestjs/common';
import {
  freezeValidationIssues,
  type ValidationIssue,
} from '@stardustsorcery/lib-common';

/**
 * Options for constructing a {@link ZodValidationException}.
 */
export interface ZodValidationExceptionOptions {
  /**
   * Occurrence-specific summary explanation (`detail` in RFC 9457 Problem Details).
   *
   * @default 'Request payload validation failed'
   */
  readonly message?: string;
  /** Underlying validation cause (e.g. `ZodError`). */
  readonly cause?: unknown;
}

/**
 * Structured `400 Bad Request` exception thrown by {@link ZodValidationPipe} when client input
 * (`@ZodBody`, `@ZodQuery`, `@ZodParams`) fails Zod schema parsing.
 *
 * Distinct from raw `ZodError` and {@link ZodResponseSerializationException} so global exception
 * filters never misclassify internal server/output `ZodError` failures as client `400` errors.
 */
export class ZodValidationException extends BadRequestException {
  override readonly name = 'ZodValidationException';

  /** Stable machine-readable error code. */
  readonly code = 'VALIDATION_FAILED' as const;

  /** Immutable field- or payload-level validation failure items. */
  readonly issues: readonly ValidationIssue[];

  constructor(
    issues: readonly ValidationIssue[],
    options?: ZodValidationExceptionOptions,
  ) {
    const message = options?.message ?? 'Request payload validation failed';
    const frozenIssues = freezeValidationIssues(issues);

    super(
      {
        statusCode: 400,
        error: 'Bad Request',
        message,
        code: 'VALIDATION_FAILED',
        errors: frozenIssues,
      },
      options !== undefined && 'cause' in options
        ? {cause: options.cause}
        : undefined,
    );
    Object.setPrototypeOf(this, new.target.prototype);

    this.issues = frozenIssues;
  }
}
