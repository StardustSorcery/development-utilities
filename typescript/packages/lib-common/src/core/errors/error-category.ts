export const ERROR_CATEGORIES = [
  'VALIDATION',
  'UNPROCESSABLE',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'PRECONDITION_FAILED',
  'RATE_LIMITED',
  'TIMEOUT',
  'UPSTREAM',
  'UNAVAILABLE',
  'INTERNAL',
] as const;

/**
 * Transport-agnostic semantic error category for domain, application, and infrastructure layers.
 */
export type ErrorCategory = (typeof ERROR_CATEGORIES)[number];

export interface ErrorCategoryDescriptor {
  readonly defaultCode: string;
  readonly defaultRetryable: boolean;
  readonly defaultExpose: boolean;
  readonly defaultPublicMessage: string;
}

export const ERROR_CATEGORY_METADATA: Readonly<
  Record<ErrorCategory, ErrorCategoryDescriptor>
> = Object.freeze({
  VALIDATION: Object.freeze({
    defaultCode: 'VALIDATION_FAILED',
    defaultRetryable: false,
    defaultExpose: true,
    defaultPublicMessage: 'Validation failed',
  }),
  UNPROCESSABLE: Object.freeze({
    defaultCode: 'UNPROCESSABLE_CONTENT',
    defaultRetryable: false,
    defaultExpose: true,
    defaultPublicMessage: 'Unprocessable content',
  }),
  UNAUTHORIZED: Object.freeze({
    defaultCode: 'UNAUTHORIZED',
    defaultRetryable: false,
    defaultExpose: true,
    defaultPublicMessage: 'Authentication required',
  }),
  FORBIDDEN: Object.freeze({
    defaultCode: 'FORBIDDEN',
    defaultRetryable: false,
    defaultExpose: true,
    defaultPublicMessage: 'Access denied',
  }),
  NOT_FOUND: Object.freeze({
    defaultCode: 'RESOURCE_NOT_FOUND',
    defaultRetryable: false,
    defaultExpose: true,
    defaultPublicMessage: 'Resource not found',
  }),
  CONFLICT: Object.freeze({
    defaultCode: 'CONFLICT',
    defaultRetryable: false,
    defaultExpose: true,
    defaultPublicMessage: 'Resource conflict',
  }),
  PRECONDITION_FAILED: Object.freeze({
    defaultCode: 'PRECONDITION_FAILED',
    defaultRetryable: false,
    defaultExpose: true,
    defaultPublicMessage: 'Precondition failed',
  }),
  RATE_LIMITED: Object.freeze({
    defaultCode: 'RATE_LIMITED',
    defaultRetryable: true,
    defaultExpose: true,
    defaultPublicMessage: 'Too many requests',
  }),
  TIMEOUT: Object.freeze({
    defaultCode: 'TIMEOUT',
    defaultRetryable: true,
    defaultExpose: false,
    defaultPublicMessage: 'Operation timed out',
  }),
  UPSTREAM: Object.freeze({
    defaultCode: 'UPSTREAM_ERROR',
    defaultRetryable: true,
    defaultExpose: false,
    defaultPublicMessage: 'Upstream service error',
  }),
  UNAVAILABLE: Object.freeze({
    defaultCode: 'SERVICE_UNAVAILABLE',
    defaultRetryable: true,
    defaultExpose: false,
    defaultPublicMessage: 'Service temporarily unavailable',
  }),
  INTERNAL: Object.freeze({
    defaultCode: 'INTERNAL_ERROR',
    defaultRetryable: false,
    defaultExpose: false,
    defaultPublicMessage: 'Internal server error',
  }),
});

const ERROR_CATEGORY_SET: ReadonlySet<string> = new Set(ERROR_CATEGORIES);

/**
 * Type guard checking whether an unknown value is a valid {@link ErrorCategory}.
 */
export function isErrorCategory(value: unknown): value is ErrorCategory {
  return typeof value === 'string' && ERROR_CATEGORY_SET.has(value);
}
