import {HttpException} from '@nestjs/common';
import {isBaseError} from '@stardustsorcery/lib-common';
import {
  createMappedTrpcError,
  getTrpcErrorMetadata,
  toTrpcError,
  type TrpcErrorMapper,
} from '@stardustsorcery/lib-trpc';
import {inspectHttpException} from '@stardustsorcery/nestjs-lib-appcore';
import type {TRPCError, TRPC_ERROR_CODE_KEY} from '@trpc/server';

/**
 * Canonical mapping from HTTP status codes to tRPC v11 {@link TRPC_ERROR_CODE_KEY} identifiers.
 */
export const HTTP_STATUS_TO_TRPC_CODE: Readonly<
  Record<number, TRPC_ERROR_CODE_KEY>
> = Object.freeze({
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  402: 'PAYMENT_REQUIRED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_SUPPORTED',
  408: 'TIMEOUT',
  409: 'CONFLICT',
  412: 'PRECONDITION_FAILED',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  422: 'UNPROCESSABLE_CONTENT',
  428: 'PRECONDITION_REQUIRED',
  429: 'TOO_MANY_REQUESTS',
  499: 'CLIENT_CLOSED_REQUEST',
  500: 'INTERNAL_SERVER_ERROR',
  501: 'NOT_IMPLEMENTED',
  502: 'BAD_GATEWAY',
  503: 'SERVICE_UNAVAILABLE',
  504: 'GATEWAY_TIMEOUT',
});

const RETRYABLE_HTTP_STATUSES: ReadonlySet<number> = new Set([
  408, 429, 502, 503, 504,
]);

/**
 * Maps an HTTP status code to its closest standard {@link TRPC_ERROR_CODE_KEY}.
 *
 * - Exact matches in {@link HTTP_STATUS_TO_TRPC_CODE} use their dedicated tRPC error code.
 * - Other `4xx` statuses (`400..499`) map to `'BAD_REQUEST'`.
 * - All `5xx` or out-of-range statuses fail closed to `'INTERNAL_SERVER_ERROR'`.
 */
export function httpStatusToTrpcCode(status: number): TRPC_ERROR_CODE_KEY {
  if (!Number.isInteger(status) || status < 400 || status >= 600) {
    return 'INTERNAL_SERVER_ERROR';
  }
  return (
    HTTP_STATUS_TO_TRPC_CODE[status] ??
    (status < 500 ? 'BAD_REQUEST' : 'INTERNAL_SERVER_ERROR')
  );
}

/**
 * Resolves `retryAfterSeconds` from a `TRPCError` (`BaseError` cause or attached `TrpcErrorMetadata`).
 */
export function resolveTrpcRetryAfterSeconds(
  error: TRPCError,
): number | undefined {
  if (isBaseError(error.cause) && error.cause.retryAfterSeconds !== undefined) {
    return error.cause.retryAfterSeconds;
  }
  return getTrpcErrorMetadata(error)?.retryAfterSeconds;
}

/**
 * Translates a NestJS {@link HttpException} into an annotated `TRPCError` using
 * `@stardustsorcery/nestjs-lib-appcore`'s shared {@link inspectHttpException}.
 */
export function mapHttpExceptionToTrpcError(
  exception: HttpException,
): TRPCError {
  const inspected = inspectHttpException(exception, {
    validationMessage: 'Input validation failed',
  });
  const trpcCode = httpStatusToTrpcCode(inspected.status);
  const serverMessage =
    exception.message.trim() !== '' ? exception.message : trpcCode;

  return createMappedTrpcError({
    code: trpcCode,
    message: serverMessage,
    cause: exception,
    ...(inspected.code !== undefined ? {appCode: inspected.code} : {}),
    expose: inspected.expose,
    ...(inspected.detail !== undefined
      ? {publicMessage: inspected.detail}
      : {}),
    retryable: RETRYABLE_HTTP_STATUSES.has(inspected.status),
    ...(inspected.retryAfterSeconds !== undefined
      ? {retryAfterSeconds: inspected.retryAfterSeconds}
      : {}),
    ...(inspected.issues !== undefined ? {errors: inspected.issues} : {}),
  });
}

/**
 * Builds a {@link TrpcErrorMapper} compatible with `implementRouter(..., { mapError })` and `toTrpcError`
 * that evaluates an optional user `customMapper` first and then translates NestJS {@link HttpException} instances.
 */
export function createNestTrpcErrorMapper(
  customMapper?: TrpcErrorMapper,
): TrpcErrorMapper {
  return (error: unknown): TRPCError | undefined => {
    const customMapped = customMapper?.(error);
    if (customMapped !== undefined) {
      return customMapped;
    }
    return error instanceof HttpException
      ? mapHttpExceptionToTrpcError(error)
      : undefined;
  };
}

/**
 * Translates any thrown value (`TRPCError`, custom-mapped exception, NestJS `HttpException`,
 * `lib-common` `BaseError`, or unexpected runtime error) into a normalized `TRPCError`.
 */
export function mapNestExceptionToTrpcError(
  error: unknown,
  customMapper?: TrpcErrorMapper,
): TRPCError {
  return toTrpcError(error, createNestTrpcErrorMapper(customMapper));
}
