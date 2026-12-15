import {describe, expect, it} from 'vitest';
import {isBaseError} from './base.error.js';
import {ERROR_CATEGORIES, isErrorCategory} from './error-category.js';
import {
  ConflictError,
  ForbiddenError,
  InternalError,
  PreconditionFailedError,
  RateLimitError,
  ResourceNotFoundError,
  ServiceUnavailableError,
  TimeoutError,
  UnauthorizedError,
  UnprocessableError,
  UpstreamError,
  ValidationError,
} from './standard-errors.js';
import {
  extractValidationIssues,
  formatValidationPath,
} from './validation-issue.js';

describe('12 core ErrorCategories & standard concrete errors', () => {
  it('defines the 12 canonical error categories and validates them with isErrorCategory', () => {
    expect(ERROR_CATEGORIES).toHaveLength(12);
    for (const category of ERROR_CATEGORIES) {
      expect(isErrorCategory(category)).toBe(true);
    }
    expect(isErrorCategory('BAD_REQUEST')).toBe(false);
    expect(isErrorCategory(404)).toBe(false);
  });

  it.each([
    [
      'VALIDATION',
      new ValidationError('Invalid fields', {
        issues: [{path: 'title', message: 'Required'}],
      }),
      'VALIDATION_FAILED',
      false,
      true,
      'Invalid fields',
    ],
    [
      'UNPROCESSABLE',
      new UnprocessableError('End date precedes start date'),
      'UNPROCESSABLE_CONTENT',
      false,
      true,
      'End date precedes start date',
    ],
    [
      'UNAUTHORIZED',
      new UnauthorizedError('Missing token'),
      'UNAUTHORIZED',
      false,
      true,
      'Missing token',
    ],
    [
      'FORBIDDEN',
      new ForbiddenError('Insufficient scope'),
      'FORBIDDEN',
      false,
      true,
      'Insufficient scope',
    ],
    [
      'NOT_FOUND',
      new ResourceNotFoundError('Item not found'),
      'RESOURCE_NOT_FOUND',
      false,
      true,
      'Item not found',
    ],
    [
      'CONFLICT',
      new ConflictError('Duplicate title'),
      'CONFLICT',
      false,
      true,
      'Duplicate title',
    ],
    [
      'PRECONDITION_FAILED',
      new PreconditionFailedError('ETag mismatch'),
      'PRECONDITION_FAILED',
      false,
      true,
      'ETag mismatch',
    ],
    [
      'RATE_LIMITED',
      new RateLimitError('Quota exceeded', {retryAfterSeconds: 30}),
      'RATE_LIMITED',
      true,
      true,
      'Quota exceeded',
    ],
    [
      'TIMEOUT',
      new TimeoutError('Postgres timed out on 10.0.1.8'),
      'TIMEOUT',
      true,
      false,
      'Operation timed out',
    ],
    [
      'UPSTREAM',
      new UpstreamError('Billing gRPC 10.0.2.4 ECONNREFUSED'),
      'UPSTREAM_ERROR',
      true,
      false,
      'Upstream service error',
    ],
    [
      'UNAVAILABLE',
      new ServiceUnavailableError('Redis failover', {retryAfterSeconds: 15}),
      'SERVICE_UNAVAILABLE',
      true,
      false,
      'Service temporarily unavailable',
    ],
    [
      'INTERNAL',
      new InternalError('KMS secret arn:aws:kms:... failed'),
      'INTERNAL_ERROR',
      false,
      false,
      'Internal server error',
    ],
  ] as const)(
    'maps %s concrete error with expected code, retryability, and exposure masking',
    (category, error, code, retryable, expose, publicMessage) => {
      expect(isBaseError(error)).toBe(true);
      expect(error.category).toBe(category);
      expect(error.code).toBe(code);
      expect(error.retryable).toBe(retryable);
      expect(error.expose).toBe(expose);
      expect(error.publicMessage).toBe(publicMessage);
    },
  );

  it('supports ResourceNotFoundError overloads, domain subclasses, and explicit expose overrides', () => {
    const cause = new Error('missing row');
    expect(new ResourceNotFoundError().message).toBe('Resource not found');

    const byResource = new ResourceNotFoundError('Task', 't-42', {
      cause,
      code: 'TASK_NOT_FOUND',
    });
    expect(byResource.message).toBe("Task 't-42' was not found");
    expect(byResource.code).toBe('TASK_NOT_FOUND');
    expect(byResource.cause).toBe(cause);
    expect(new ResourceNotFoundError('Revision', 7).message).toBe(
      "Revision '7' was not found",
    );

    class DuplicateTaskTitleError extends ConflictError {
      override readonly name = 'DuplicateTaskTitleError';
      constructor(title: string) {
        super(`A task with title '${title}' already exists`, {
          code: 'DUPLICATE_TASK_TITLE',
        });
      }
    }
    const duplicate = new DuplicateTaskTitleError('Ship');
    expect(duplicate.category).toBe('CONFLICT');
    expect(duplicate.code).toBe('DUPLICATE_TASK_TITLE');

    const maskedAuth = new UnauthorizedError('JWT kid=2026 invalid', {
      expose: false,
      publicMessage: 'Invalid credentials',
    });
    expect(maskedAuth.publicMessage).toBe('Invalid credentials');
  });
});

describe('formatValidationPath & extractValidationIssues', () => {
  it('preserves empty-string object keys while omitting path only on root segments', () => {
    expect(formatValidationPath([])).toBeUndefined();
    expect(formatValidationPath([''])).toBe('');
    expect(formatValidationPath(['items', 0, {key: 'title'}])).toBe(
      'items.0.title',
    );
  });

  it('extracts frozen ValidationIssue items from Zod, Standard Schema v1, and BaseError', () => {
    const extracted = extractValidationIssues({
      issues: [
        {code: 'too_small', path: ['patch', 'title'], message: 'Too small'},
        {code: 'custom', path: [], message: 'Root failure'},
        {path: [{key: ''}], message: 'Empty key'},
      ],
    });

    expect(extracted).toEqual([
      {path: 'patch.title', message: 'Too small'},
      {message: 'Root failure'},
      {path: '', message: 'Empty key'},
    ]);
    expect('path' in (extracted?.[1] ?? {})).toBe(false);
    expect('path' in (extracted?.[2] ?? {})).toBe(true);
    expect(Object.isFrozen(extracted)).toBe(true);

    expect(extractValidationIssues(new Error('plain'))).toBeUndefined();
    expect(extractValidationIssues({issues: [{path: [{}]}]})).toBeUndefined();
  });
});
