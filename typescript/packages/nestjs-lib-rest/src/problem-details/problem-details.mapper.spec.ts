import {
  BadRequestException,
  ForbiddenException,
  HttpStatus,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import {
  ConflictError,
  ERROR_CATEGORIES,
  InternalError,
  RateLimitError,
  ResourceNotFoundError,
  ServiceUnavailableError,
  UnprocessableError,
  ValidationError,
} from '@stardustsorcery/lib-common';
import {describe, expect, it} from 'vitest';
import {z} from 'zod';
import {ZodResponseSerializationException} from '../validation/zod-response-serialization.exception.js';
import {ZodValidationException} from '../validation/zod-validation.exception.js';
import {
  ERROR_CATEGORY_TO_HTTP_STATUS,
  buildProblemDetails,
  errorCategoryToHttpStatus,
  resolveProblemDetails,
} from './problem-details.mapper.js';

class DuplicateSlugError extends ConflictError {
  override readonly name = 'DuplicateSlugError';

  constructor(slug: string) {
    super(`Slug '${slug}' is already taken`, {code: 'DUPLICATE_SLUG'});
  }
}

describe('problem-details.mapper', () => {
  it('maps every ErrorCategory in lib-common deterministically to an HTTP status code', () => {
    expect(Object.keys(ERROR_CATEGORY_TO_HTTP_STATUS)).toHaveLength(
      ERROR_CATEGORIES.length,
    );
    for (const category of ERROR_CATEGORIES) {
      const status = errorCategoryToHttpStatus(category);
      expect(Number.isInteger(status)).toBe(true);
      expect(status).toBe(ERROR_CATEGORY_TO_HTTP_STATUS[category]);
      expect(status).toBeGreaterThanOrEqual(400);
      expect(status).toBeLessThan(600);
    }
  });

  it('maps 4xx BaseError subclasses with code, publicMessage detail, Retry-After, validation issues, and typeBaseUri', () => {
    expect(
      buildProblemDetails(new ResourceNotFoundError('Task', 'task-42'), {
        typeBaseUri: 'https://api.example.com/problems/',
        instance: '/api/tasks/task-42',
        requestId: 'req-1',
      }),
    ).toEqual({
      type: 'https://api.example.com/problems/resource-not-found',
      title: 'Not Found',
      status: 404,
      detail: "Task 'task-42' was not found",
      instance: '/api/tasks/task-42',
      code: 'RESOURCE_NOT_FOUND',
      requestId: 'req-1',
    });

    expect(buildProblemDetails(new DuplicateSlugError('hello'))).toMatchObject({
      type: 'about:blank',
      title: 'Conflict',
      status: 409,
      detail: "Slug 'hello' is already taken",
      code: 'DUPLICATE_SLUG',
    });

    expect(
      buildProblemDetails(new UnprocessableError('Cannot archive draft task')),
    ).toMatchObject({
      title: 'Unprocessable Content',
      status: 422,
      code: 'UNPROCESSABLE_CONTENT',
      detail: 'Cannot archive draft task',
    });

    const rateLimited = resolveProblemDetails(
      new RateLimitError('Quota exceeded', {retryAfterSeconds: 29.2}),
    );
    expect(rateLimited.problem).toMatchObject({
      status: 429,
      title: 'Too Many Requests',
      code: 'RATE_LIMITED',
      detail: 'Quota exceeded',
    });
    expect(rateLimited.retryAfter).toBe('30');

    expect(
      buildProblemDetails(
        new ValidationError('Invalid filter', {
          issues: [{path: 'limit', message: 'Must be positive'}],
        }),
      ),
    ).toEqual({
      type: 'about:blank',
      title: 'Bad Request',
      status: 400,
      detail: 'Invalid filter',
      code: 'VALIDATION_FAILED',
      errors: [{path: 'limit', message: 'Must be positive'}],
    });
  });

  it('masks 5xx BaseError, HttpException, ZodResponseSerializationException, raw ZodError, and upstream errors', () => {
    const internalBase = buildProblemDetails(
      new InternalError('postgres://admin:supersecret@db:5432/prod timeout'),
      {requestId: 'req-500'},
    );
    expect(internalBase).toEqual({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
      code: 'INTERNAL_ERROR',
      requestId: 'req-500',
    });
    expect('detail' in internalBase).toBe(false);

    const plannedMaintenance = resolveProblemDetails(
      new ServiceUnavailableError('Scheduled maintenance until 04:00 UTC', {
        expose: true,
        retryAfterSeconds: 120,
      }),
    );
    expect(plannedMaintenance.problem).toMatchObject({
      status: 503,
      title: 'Service Unavailable',
      detail: 'Scheduled maintenance until 04:00 UTC',
      code: 'SERVICE_UNAVAILABLE',
    });
    expect(plannedMaintenance.retryAfter).toBe('120');

    expect(
      buildProblemDetails(
        new InternalServerErrorException('SELECT password_hash FROM users'),
      ),
    ).toEqual({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
      code: 'INTERNAL_ERROR',
    });

    const schema = z.object({passwordHash: z.string()});
    const parseResult = schema.safeParse({});
    if (parseResult.success) {
      throw new Error('Expected Zod parse failure');
    }

    const serializationProblem = buildProblemDetails(
      new ZodResponseSerializationException(parseResult.error, HttpStatus.OK),
    );
    expect(serializationProblem).toEqual({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
      code: 'INTERNAL_ERROR',
    });
    expect('errors' in serializationProblem).toBe(false);

    const rawZodProblem = buildProblemDetails(parseResult.error);
    expect(rawZodProblem).toEqual({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
      code: 'INTERNAL_ERROR',
    });

    // Arbitrary upstream HTTP client error carrying `.status = 401` fails closed to 500
    const upstreamAxiosLikeError = Object.assign(
      new Error('Upstream API key sk_live_secret rejected'),
      {status: 401},
    );
    expect(buildProblemDetails(upstreamAxiosLikeError)).toEqual({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
      code: 'INTERNAL_ERROR',
    });
  });

  it('normalizes ZodValidationException, NestJS ValidationPipe string[], auto-404 query stripping, and body-parser 413/415', () => {
    expect(
      buildProblemDetails(
        new ZodValidationException(
          [{path: 'email', message: 'Invalid email address'}],
          {message: 'Invalid user payload'},
        ),
      ),
    ).toEqual({
      type: 'about:blank',
      title: 'Bad Request',
      status: 400,
      detail: 'Invalid user payload',
      code: 'VALIDATION_FAILED',
      errors: [{path: 'email', message: 'Invalid email address'}],
    });

    expect(
      buildProblemDetails(
        new BadRequestException({
          statusCode: 400,
          error: 'Bad Request',
          message: ['email must be an email', 'age must not be less than 0'],
        }),
      ),
    ).toEqual({
      type: 'about:blank',
      title: 'Bad Request',
      status: 400,
      detail: 'Request validation failed',
      code: 'VALIDATION_FAILED',
      errors: [
        {message: 'email must be an email'},
        {message: 'age must not be less than 0'},
      ],
    });

    expect(
      buildProblemDetails(
        new ForbiddenException('Insufficient role permissions'),
      ),
    ).toMatchObject({
      status: 403,
      title: 'Forbidden',
      detail: 'Insufficient role permissions',
      code: 'FORBIDDEN',
    });

    expect(
      buildProblemDetails(
        new NotFoundException('Cannot GET /api/orders?access_token=secret-jwt'),
      ).detail,
    ).toBe('Cannot GET /api/orders');

    expect(
      buildProblemDetails({
        type: 'entity.too.large',
        status: 413,
        message: 'request entity too large',
      }),
    ).toMatchObject({
      status: 413,
      title: 'Payload Too Large',
      code: 'PAYLOAD_TOO_LARGE',
    });

    expect(
      buildProblemDetails({
        type: 'charset.unsupported',
        statusCode: 415,
      }),
    ).toMatchObject({
      status: 415,
      title: 'Unsupported Media Type',
      code: 'UNSUPPORTED_MEDIA_TYPE',
    });
  });
});
