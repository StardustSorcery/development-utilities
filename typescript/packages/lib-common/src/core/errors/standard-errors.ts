import {BaseError} from './base.error.js';
import {
  freezeValidationIssues,
  type ValidationIssue,
} from './validation-issue.js';

/**
 * Common constructor options for concrete semantic error subclasses.
 */
export interface StandardErrorOptions extends ErrorOptions {
  readonly code?: string;
  readonly expose?: boolean;
  readonly publicMessage?: string;
}

export interface ValidationErrorOptions extends StandardErrorOptions {
  readonly issues?: readonly ValidationIssue[];
}

export interface RetryDelayErrorOptions extends StandardErrorOptions {
  readonly retryAfterSeconds?: number;
}

export interface TransientErrorOptions extends RetryDelayErrorOptions {
  readonly retryable?: boolean;
}

export interface InternalErrorOptions extends StandardErrorOptions {
  readonly retryable?: boolean;
}

/**
 * Structured input or field validation failure (`category: 'VALIDATION'`).
 */
export class ValidationError extends BaseError {
  override readonly name: string = 'ValidationError';
  override readonly issues: readonly ValidationIssue[];

  constructor(message = 'Validation failed', options?: ValidationErrorOptions) {
    const frozenIssues = freezeValidationIssues(options?.issues ?? []);
    super(message, {
      ...options,
      category: 'VALIDATION',
      retryable: false,
      issues: frozenIssues,
    });
    this.issues = frozenIssues;
  }
}

/**
 * Semantic or domain-rule violation on syntactically valid input (`category: 'UNPROCESSABLE'`).
 */
export class UnprocessableError extends BaseError {
  override readonly name: string = 'UnprocessableError';

  constructor(
    message = 'Unprocessable content',
    options?: ValidationErrorOptions,
  ) {
    super(message, {
      ...options,
      category: 'UNPROCESSABLE',
      retryable: false,
    });
  }
}

/**
 * Caller is unauthenticated or presented invalid credentials (`category: 'UNAUTHORIZED'`).
 */
export class UnauthorizedError extends BaseError {
  override readonly name: string = 'UnauthorizedError';

  constructor(
    message = 'Authentication required',
    options?: StandardErrorOptions,
  ) {
    super(message, {
      ...options,
      category: 'UNAUTHORIZED',
      retryable: false,
    });
  }
}

/**
 * Caller is authenticated but lacks permission (`category: 'FORBIDDEN'`).
 */
export class ForbiddenError extends BaseError {
  override readonly name: string = 'ForbiddenError';

  constructor(message = 'Access denied', options?: StandardErrorOptions) {
    super(message, {
      ...options,
      category: 'FORBIDDEN',
      retryable: false,
    });
  }
}

/**
 * Requested resource or entity does not exist (`category: 'NOT_FOUND'`).
 * Supports both `(message?, options?)` and `(resource, identifier, options?)`.
 */
export class ResourceNotFoundError extends BaseError {
  override readonly name: string = 'ResourceNotFoundError';

  constructor(message?: string, options?: StandardErrorOptions);
  constructor(
    resource: string,
    identifier: string | number,
    options?: StandardErrorOptions,
  );
  constructor(
    messageOrResource = 'Resource not found',
    optionsOrIdentifier?: StandardErrorOptions | string | number,
    maybeOptions?: StandardErrorOptions,
  ) {
    if (
      typeof optionsOrIdentifier === 'string' ||
      typeof optionsOrIdentifier === 'number'
    ) {
      super(
        `${messageOrResource} '${String(optionsOrIdentifier)}' was not found`,
        {
          ...maybeOptions,
          category: 'NOT_FOUND',
          retryable: false,
        },
      );
      return;
    }

    super(messageOrResource, {
      ...optionsOrIdentifier,
      category: 'NOT_FOUND',
      retryable: false,
    });
  }
}

/**
 * Duplicate resource, state conflict, or concurrency conflict (`category: 'CONFLICT'`).
 */
export class ConflictError extends BaseError {
  override readonly name: string = 'ConflictError';

  constructor(message = 'Resource conflict', options?: StandardErrorOptions) {
    super(message, {
      ...options,
      category: 'CONFLICT',
      retryable: false,
    });
  }
}

/**
 * Conditional request or optimistic concurrency precondition failed (`category: 'PRECONDITION_FAILED'`).
 */
export class PreconditionFailedError extends BaseError {
  override readonly name: string = 'PreconditionFailedError';

  constructor(message = 'Precondition failed', options?: StandardErrorOptions) {
    super(message, {
      ...options,
      category: 'PRECONDITION_FAILED',
      retryable: false,
    });
  }
}

/**
 * Rate limit or quota exceeded (`category: 'RATE_LIMITED'`). Retryable by default.
 */
export class RateLimitError extends BaseError {
  override readonly name: string = 'RateLimitError';

  constructor(message = 'Too many requests', options?: RetryDelayErrorOptions) {
    super(message, {
      ...options,
      category: 'RATE_LIMITED',
      retryable: true,
    });
  }
}

/**
 * Operation or upstream deadline exceeded (`category: 'TIMEOUT'`).
 * Retryable and non-exposable (`expose = false`) by default.
 */
export class TimeoutError extends BaseError {
  override readonly name: string = 'TimeoutError';

  constructor(
    message = 'Operation timed out',
    options?: TransientErrorOptions,
  ) {
    super(message, {
      ...options,
      category: 'TIMEOUT',
      retryable: options?.retryable ?? true,
    });
  }
}

/**
 * Upstream or external dependency returned an invalid/failed response (`category: 'UPSTREAM'`).
 * Retryable and non-exposable (`expose = false`) by default.
 */
export class UpstreamError extends BaseError {
  override readonly name: string = 'UpstreamError';

  constructor(
    message = 'Upstream service error',
    options?: TransientErrorOptions,
  ) {
    super(message, {
      ...options,
      category: 'UPSTREAM',
      retryable: options?.retryable ?? true,
    });
  }
}

/**
 * Service is temporarily unavailable or in maintenance (`category: 'UNAVAILABLE'`).
 * Retryable and non-exposable (`expose = false`) by default.
 */
export class ServiceUnavailableError extends BaseError {
  override readonly name: string = 'ServiceUnavailableError';

  constructor(
    message = 'Service temporarily unavailable',
    options?: TransientErrorOptions,
  ) {
    super(message, {
      ...options,
      category: 'UNAVAILABLE',
      retryable: options?.retryable ?? true,
    });
  }
}

/**
 * Unexpected internal failure or invariant violation (`category: 'INTERNAL'`).
 * Non-retryable and non-exposable (`expose = false`) by default.
 */
export class InternalError extends BaseError {
  override readonly name: string = 'InternalError';

  constructor(
    message = 'Internal server error',
    options?: InternalErrorOptions,
  ) {
    super(message, {
      ...options,
      category: 'INTERNAL',
      retryable: options?.retryable ?? false,
    });
  }
}
