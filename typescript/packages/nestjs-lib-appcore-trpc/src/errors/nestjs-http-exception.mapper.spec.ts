import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  ConflictError,
  InternalError,
  RateLimitError,
  ResourceNotFoundError,
  ValidationError,
} from '@stardustsorcery/lib-common';
import {
  createMappedTrpcError,
  getTrpcErrorMetadata,
} from '@stardustsorcery/lib-trpc';
import {TRPCError, type TRPC_ERROR_CODE_KEY} from '@trpc/server';
import {describe, expect, it} from 'vitest';
import {z} from 'zod';
import {
  httpStatusToTrpcCode,
  mapExpressMiddlewareErrorToTrpcError,
  mapHttpExceptionToTrpcError,
  mapNestExceptionToTrpcError,
} from './index.js';
import {resolveTrpcRetryAfterSeconds} from './nestjs-http-exception.mapper.js';

describe('nestjs-http-exception.mapper & express error mapping', () => {
  describe('httpStatusToTrpcCode', () => {
    it.each<[number, TRPC_ERROR_CODE_KEY]>([
      [400, 'BAD_REQUEST'],
      [401, 'UNAUTHORIZED'],
      [402, 'PAYMENT_REQUIRED'],
      [403, 'FORBIDDEN'],
      [404, 'NOT_FOUND'],
      [405, 'METHOD_NOT_SUPPORTED'],
      [408, 'TIMEOUT'],
      [409, 'CONFLICT'],
      [412, 'PRECONDITION_FAILED'],
      [413, 'PAYLOAD_TOO_LARGE'],
      [415, 'UNSUPPORTED_MEDIA_TYPE'],
      [422, 'UNPROCESSABLE_CONTENT'],
      [428, 'PRECONDITION_REQUIRED'],
      [429, 'TOO_MANY_REQUESTS'],
      [499, 'CLIENT_CLOSED_REQUEST'],
      [500, 'INTERNAL_SERVER_ERROR'],
      [501, 'NOT_IMPLEMENTED'],
      [502, 'BAD_GATEWAY'],
      [503, 'SERVICE_UNAVAILABLE'],
      [504, 'GATEWAY_TIMEOUT'],
      [410, 'BAD_REQUEST'],
      [418, 'BAD_REQUEST'],
      [507, 'INTERNAL_SERVER_ERROR'],
      [200, 'INTERNAL_SERVER_ERROR'],
      [600, 'INTERNAL_SERVER_ERROR'],
      [Number.NaN, 'INTERNAL_SERVER_ERROR'],
    ])('maps HTTP status %s -> %s', (status, expected) => {
      expect(httpStatusToTrpcCode(status)).toBe(expected);
    });
  });

  describe('mapHttpExceptionToTrpcError', () => {
    it('translates 4xx HttpExceptions, ValidationPipe string[], structured errors, and auto-404 query stripping', () => {
      const unauthorized = mapHttpExceptionToTrpcError(
        new UnauthorizedException('Bearer token expired'),
      );
      expect(unauthorized.code).toBe('UNAUTHORIZED');
      expect(getTrpcErrorMetadata(unauthorized)).toMatchObject({
        expose: true,
        publicMessage: 'Bearer token expired',
        retryable: false,
      });

      const forbidden = mapHttpExceptionToTrpcError(
        new HttpException('Insufficient role', HttpStatus.FORBIDDEN),
      );
      expect(forbidden.code).toBe('FORBIDDEN');
      expect(getTrpcErrorMetadata(forbidden)?.publicMessage).toBe(
        'Insufficient role',
      );

      const autoNotFound = mapHttpExceptionToTrpcError(
        new NotFoundException('Cannot GET /api/items?apiKey=secret-123#frag'),
      );
      expect(autoNotFound.code).toBe('NOT_FOUND');
      expect(getTrpcErrorMetadata(autoNotFound)?.publicMessage).toBe(
        'Cannot GET /api/items',
      );

      const conflict = mapHttpExceptionToTrpcError(
        new ConflictException({
          code: 'EMAIL_TAKEN',
          message: 'Email already registered',
        }),
      );
      expect(conflict.code).toBe('CONFLICT');
      expect(getTrpcErrorMetadata(conflict)).toMatchObject({
        appCode: 'EMAIL_TAKEN',
        expose: true,
        publicMessage: 'Email already registered',
      });

      const unprocessable = mapHttpExceptionToTrpcError(
        new UnprocessableEntityException({
          message: 'Semantic rule failed',
          errors: [{path: 'endDate', message: 'Must be after startDate'}],
        }),
      );
      expect(unprocessable.code).toBe('UNPROCESSABLE_CONTENT');
      expect(getTrpcErrorMetadata(unprocessable)).toMatchObject({
        appCode: 'VALIDATION_FAILED',
        expose: true,
        publicMessage: 'Semantic rule failed',
        errors: [{path: 'endDate', message: 'Must be after startDate'}],
      });

      const pipeError = mapHttpExceptionToTrpcError(
        new BadRequestException([
          'title must not be empty',
          'limit must not be less than 1',
        ]),
      );
      expect(pipeError.code).toBe('BAD_REQUEST');
      expect(getTrpcErrorMetadata(pipeError)).toEqual({
        appCode: 'VALIDATION_FAILED',
        expose: true,
        publicMessage: 'Input validation failed',
        retryable: false,
        errors: [
          {message: 'title must not be empty'},
          {message: 'limit must not be less than 1'},
        ],
      });
    });

    it('marks 5xx HttpExceptions with expose: false while preserving unredacted server message, cause, and retryAfterSeconds', () => {
      const internal = new InternalServerErrorException(
        'Connection failed: postgres://admin:TopSecret@db.internal:5432/app',
      );
      const mappedInternal = mapHttpExceptionToTrpcError(internal);

      expect(mappedInternal.code).toBe('INTERNAL_SERVER_ERROR');
      expect(mappedInternal.cause).toBe(internal);
      expect(mappedInternal.message).toContain('TopSecret');
      expect(getTrpcErrorMetadata(mappedInternal)).toEqual({
        expose: false,
        retryable: false,
      });

      const unavailable = new ServiceUnavailableException({
        code: 'MAINTENANCE_WINDOW',
        message: 'Internal cluster migration node-03',
        retryAfterSeconds: 45,
      });
      const mappedUnavailable = mapHttpExceptionToTrpcError(unavailable);

      expect(mappedUnavailable.code).toBe('SERVICE_UNAVAILABLE');
      expect(getTrpcErrorMetadata(mappedUnavailable)).toEqual({
        appCode: 'MAINTENANCE_WINDOW',
        expose: false,
        retryable: true,
        retryAfterSeconds: 45,
      });
      expect(resolveTrpcRetryAfterSeconds(mappedUnavailable)).toBe(45);
    });
  });

  describe('mapNestExceptionToTrpcError & mapExpressMiddlewareErrorToTrpcError', () => {
    it('evaluates custom mapError -> HttpException -> lib-common BaseError -> fail-closed 500 fallback', () => {
      class LegacyAuthError extends Error {}

      const customMapper = (err: unknown): TRPCError | undefined => {
        if (err instanceof LegacyAuthError) {
          return createMappedTrpcError({
            code: 'FORBIDDEN',
            message: err.message,
            cause: err,
            appCode: 'LEGACY_FORBIDDEN',
            expose: true,
            publicMessage: 'Legacy access denied',
          });
        }
        return undefined;
      };

      const existing = new TRPCError({code: 'NOT_FOUND', message: 'Missing'});
      expect(mapNestExceptionToTrpcError(existing, customMapper)).toBe(
        existing,
      );

      const fromCustom = mapNestExceptionToTrpcError(
        new LegacyAuthError('internal token scope mismatch'),
        customMapper,
      );
      expect(fromCustom.code).toBe('FORBIDDEN');
      expect(getTrpcErrorMetadata(fromCustom)?.appCode).toBe(
        'LEGACY_FORBIDDEN',
      );

      expect(
        mapNestExceptionToTrpcError(
          new ForbiddenException('Admin required'),
          customMapper,
        ).code,
      ).toBe('FORBIDDEN');

      expect(
        mapNestExceptionToTrpcError(new ResourceNotFoundError('Task', 'task-1'))
          .code,
      ).toBe('NOT_FOUND');

      const fromConflict = mapNestExceptionToTrpcError(
        new ConflictError('Duplicate title', {code: 'DUPLICATE_TASK_TITLE'}),
      );
      expect(fromConflict.code).toBe('CONFLICT');
      expect(getTrpcErrorMetadata(fromConflict)?.appCode).toBe(
        'DUPLICATE_TASK_TITLE',
      );

      const fromValidation = mapNestExceptionToTrpcError(
        new ValidationError('Invalid fields', {
          issues: [{path: 'title', message: 'Required'}],
        }),
      );
      expect(fromValidation.code).toBe('BAD_REQUEST');
      expect(getTrpcErrorMetadata(fromValidation)?.errors).toEqual([
        {path: 'title', message: 'Required'},
      ]);

      const fromRateLimit = mapNestExceptionToTrpcError(
        new RateLimitError('Slow down', {retryAfterSeconds: 20}),
      );
      expect(fromRateLimit.code).toBe('TOO_MANY_REQUESTS');
      expect(resolveTrpcRetryAfterSeconds(fromRateLimit)).toBe(20);

      const fromInternalBase = mapNestExceptionToTrpcError(
        new InternalError('Disk volume /mnt/data0 full'),
      );
      expect(fromInternalBase.code).toBe('INTERNAL_SERVER_ERROR');
      expect(getTrpcErrorMetadata(fromInternalBase)?.expose).toBe(false);

      const zodResult = z.object({secretRowId: z.uuid()}).safeParse({
        secretRowId: 'bad',
      });
      expect(zodResult.success).toBe(false);
      if (!zodResult.success) {
        const fromRawZod = mapNestExceptionToTrpcError(zodResult.error);
        expect(fromRawZod.code).toBe('INTERNAL_SERVER_ERROR');
        expect(getTrpcErrorMetadata(fromRawZod)?.expose).toBe(false);
      }

      const fromUnexpected = mapNestExceptionToTrpcError(
        new Error('secret connection password'),
      );
      expect(fromUnexpected.code).toBe('INTERNAL_SERVER_ERROR');
      expect(getTrpcErrorMetadata(fromUnexpected)?.expose).toBe(false);
    });

    it.each<[Error, TRPC_ERROR_CODE_KEY]>([
      [
        Object.assign(new SyntaxError('Unexpected end of JSON input'), {
          status: 400,
          type: 'entity.parse.failed',
        }),
        'PARSE_ERROR',
      ],
      [
        Object.assign(new Error('request entity too large'), {
          status: 413,
          type: 'entity.too.large',
        }),
        'PAYLOAD_TOO_LARGE',
      ],
      [
        Object.assign(new Error('unsupported charset "ISO-8859-1"'), {
          status: 415,
          type: 'charset.unsupported',
        }),
        'UNSUPPORTED_MEDIA_TYPE',
      ],
      [
        Object.assign(new Error('request aborted'), {
          status: 400,
          type: 'request.aborted',
        }),
        'CLIENT_CLOSED_REQUEST',
      ],
    ])(
      'maps Express body-parser error (%o) -> %s',
      (bodyParserError, expectedCode) => {
        expect(mapExpressMiddlewareErrorToTrpcError(bodyParserError).code).toBe(
          expectedCode,
        );
      },
    );
  });
});
