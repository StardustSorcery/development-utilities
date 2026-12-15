import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {describe, expect, it} from 'vitest';
import {
  classifyBodyParserError,
  claimExpressMountPaths,
  formatRetryAfterHeader,
  inspectHttpException,
  isTerminusHealthCheckException,
  isTerminusHealthCheckResult,
  resolveStaticMountPath,
} from './index.js';

describe('src/http shared NestJS & Express utilities', () => {
  it('inspects 4xx/5xx NestJS HttpExceptions, normalizes ValidationPipe arrays, and strips auto-404 query secrets', () => {
    expect(inspectHttpException(new ForbiddenException('Admin only'))).toEqual({
      status: 403,
      expose: true,
      detail: 'Admin only',
    });

    expect(
      inspectHttpException(new HttpException('Custom string error', 418)),
    ).toEqual({
      status: 418,
      expose: true,
      detail: 'Custom string error',
    });

    expect(
      inspectHttpException(
        new NotFoundException('Cannot GET /api/orders?apiKey=secret#frag'),
      ),
    ).toEqual({
      status: 404,
      expose: true,
      detail: 'Cannot GET /api/orders',
    });

    expect(
      inspectHttpException(
        new BadRequestException(['email must be valid', '  age >= 0  ']),
      ),
    ).toEqual({
      status: 400,
      expose: true,
      code: 'VALIDATION_FAILED',
      detail: 'Request validation failed',
      issues: [{message: 'email must be valid'}, {message: 'age >= 0'}],
    });

    expect(
      inspectHttpException(new BadRequestException(['field invalid']), {
        validationMessage: 'Input validation failed',
      }),
    ).toMatchObject({
      detail: 'Input validation failed',
    });

    expect(
      inspectHttpException(
        new ConflictException({
          code: 'SLUG_TAKEN',
          detail: 'Slug exists',
          errors: [{path: 'slug', message: 'Duplicate'}],
        }),
      ),
    ).toEqual({
      status: 409,
      expose: true,
      code: 'SLUG_TAKEN',
      detail: 'Slug exists',
      issues: [{path: 'slug', message: 'Duplicate'}],
    });

    // 5xx suppresses detail and issues while preserving code & retryAfterSeconds
    expect(
      inspectHttpException(
        new ServiceUnavailableException({
          code: 'MAINTENANCE',
          message: 'Internal node-03 Maintenance',
          retryAfterSeconds: 30,
        }),
      ),
    ).toEqual({
      status: 503,
      expose: false,
      code: 'MAINTENANCE',
      retryAfterSeconds: 30,
    });

    // Out-of-range status clamps to 500
    expect(
      inspectHttpException(new HttpException('Misconfigured status', 200)),
    ).toEqual({
      status: 500,
      expose: false,
    });
  });

  it('detects @nestjs/terminus 503 HealthCheckResult payloads without matching ordinary 503 exceptions', () => {
    const terminus503 = new ServiceUnavailableException({
      status: 'shutting_down',
      info: {readiness: {status: 'up'}},
      error: {},
      details: {readiness: {status: 'up'}},
    });
    expect(isTerminusHealthCheckResult(terminus503.getResponse())).toBe(true);
    expect(isTerminusHealthCheckException(terminus503)).toBe(true);
    expect(
      isTerminusHealthCheckException(
        new ServiceUnavailableException('DB down'),
      ),
    ).toBe(false);
    expect(
      isTerminusHealthCheckException(new InternalServerErrorException('Crash')),
    ).toBe(false);
  });

  it('classifies Express body-parser errors without misclassifying arbitrary upstream HTTP client errors', () => {
    expect(
      classifyBodyParserError(
        Object.assign(new SyntaxError('Bad JSON'), {
          status: 400,
          type: 'entity.parse.failed',
        }),
      ),
    ).toEqual({
      kind: 'PARSE_ERROR',
      status: 400,
      code: 'PARSE_ERROR',
      detail: 'Invalid JSON payload',
    });

    expect(
      classifyBodyParserError({type: 'entity.too.large', status: 413}),
    ).toEqual({
      kind: 'PAYLOAD_TOO_LARGE',
      status: 413,
      code: 'PAYLOAD_TOO_LARGE',
      detail: 'Request payload exceeds the maximum allowed size',
    });

    expect(
      classifyBodyParserError({type: 'charset.unsupported', statusCode: 415}),
    ).toEqual({
      kind: 'UNSUPPORTED_MEDIA_TYPE',
      status: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      detail: 'Unsupported content encoding or charset',
    });

    expect(classifyBodyParserError({type: 'request.aborted'})).toEqual({
      kind: 'CLIENT_CLOSED_REQUEST',
      status: 499,
      code: 'CLIENT_CLOSED_REQUEST',
      detail: 'Client closed request',
    });

    // Upstream HTTP client errors with `.status` but no body-parser `.type` return undefined
    expect(
      classifyBodyParserError(
        Object.assign(new Error('Upstream secret'), {status: 413}),
      ),
    ).toBeUndefined();

    expect(formatRetryAfterHeader(undefined)).toBeUndefined();
    expect(formatRetryAfterHeader(-1)).toBeUndefined();
    expect(formatRetryAfterHeader(12.2)).toBe('13');
  });

  it('validates static mount paths and enforces cross-module collision detection on an Express app instance', () => {
    expect(resolveStaticMountPath('  trpc//v1/ ', '/trpc', 'path')).toBe(
      '/trpc/v1',
    );
    expect(
      resolveStaticMountPath('/', '/', 'rootPath', {disallowRoot: false}),
    ).toBe('/');
    expect(() => resolveStaticMountPath('/', '/trpc', 'path')).toThrow(
      RangeError,
    );
    expect(() => resolveStaticMountPath('/trpc/:id', '/trpc', 'path')).toThrow(
      RangeError,
    );

    const fakeExpressApp = {};
    claimExpressMountPaths(
      fakeExpressApp,
      ['/livez', '/readyz'],
      'HealthModule',
    );
    expect(() => {
      claimExpressMountPaths(fakeExpressApp, ['/readyz'], 'TrpcModule');
    }).toThrow(
      'TrpcModule path "/readyz" conflicts with a route already mounted by HealthModule on this Express instance.',
    );
  });
});
