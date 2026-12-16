import {
  extractValidationIssues,
  isBaseError,
  sanitizeRequestId,
  type ValidationIssue,
} from '@stardustsorcery/lib-common';
import type {
  ProcedureType,
  TRPCDefaultErrorData,
  TRPCDefaultErrorShape,
  TRPCError,
  TRPCErrorFormatter,
  TRPCErrorShape,
  TRPC_ERROR_CODE_KEY,
  TRPC_ERROR_CODE_NUMBER,
} from '@trpc/server';
import {getTrpcErrorMetadata} from './error-mapping.js';

const SERVER_ERROR_TRPC_CODES: ReadonlySet<TRPC_ERROR_CODE_KEY> = new Set([
  'INTERNAL_SERVER_ERROR',
  'NOT_IMPLEMENTED',
  'BAD_GATEWAY',
  'SERVICE_UNAVAILABLE',
  'GATEWAY_TIMEOUT',
]);

const DEFAULT_RETRYABLE_TRPC_CODES: ReadonlySet<TRPC_ERROR_CODE_KEY> = new Set([
  'TOO_MANY_REQUESTS',
  'BAD_GATEWAY',
  'SERVICE_UNAVAILABLE',
  'GATEWAY_TIMEOUT',
]);

const DEFAULT_PUBLIC_MESSAGE_BY_TRPC_CODE: Readonly<
  Record<TRPC_ERROR_CODE_KEY, string>
> = Object.freeze({
  PARSE_ERROR: 'Invalid JSON payload',
  BAD_REQUEST: 'Bad request',
  INTERNAL_SERVER_ERROR: 'Internal server error',
  NOT_IMPLEMENTED: 'Not implemented',
  BAD_GATEWAY: 'Bad gateway',
  SERVICE_UNAVAILABLE: 'Service temporarily unavailable',
  GATEWAY_TIMEOUT: 'Gateway timeout',
  UNAUTHORIZED: 'Authentication required',
  PAYMENT_REQUIRED: 'Payment required',
  FORBIDDEN: 'Access denied',
  NOT_FOUND: 'Resource not found',
  METHOD_NOT_SUPPORTED: 'Method not supported',
  TIMEOUT: 'Request timeout',
  CONFLICT: 'Resource conflict',
  PRECONDITION_FAILED: 'Precondition failed',
  PAYLOAD_TOO_LARGE: 'Payload too large',
  UNSUPPORTED_MEDIA_TYPE: 'Unsupported media type',
  UNPROCESSABLE_CONTENT: 'Unprocessable content',
  PRECONDITION_REQUIRED: 'Precondition required',
  TOO_MANY_REQUESTS: 'Too many requests',
  CLIENT_CLOSED_REQUEST: 'Client closed request',
});

const DEFAULT_APP_CODE_BY_TRPC_CODE: Readonly<
  Record<TRPC_ERROR_CODE_KEY, string>
> = Object.freeze({
  PARSE_ERROR: 'PARSE_ERROR',
  BAD_REQUEST: 'BAD_REQUEST',
  INTERNAL_SERVER_ERROR: 'INTERNAL_ERROR',
  NOT_IMPLEMENTED: 'NOT_IMPLEMENTED',
  BAD_GATEWAY: 'UPSTREAM_ERROR',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  GATEWAY_TIMEOUT: 'TIMEOUT',
  UNAUTHORIZED: 'UNAUTHORIZED',
  PAYMENT_REQUIRED: 'PAYMENT_REQUIRED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'RESOURCE_NOT_FOUND',
  METHOD_NOT_SUPPORTED: 'METHOD_NOT_SUPPORTED',
  TIMEOUT: 'TIMEOUT',
  CONFLICT: 'CONFLICT',
  PRECONDITION_FAILED: 'PRECONDITION_FAILED',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  UNSUPPORTED_MEDIA_TYPE: 'UNSUPPORTED_MEDIA_TYPE',
  UNPROCESSABLE_CONTENT: 'UNPROCESSABLE_CONTENT',
  PRECONDITION_REQUIRED: 'PRECONDITION_REQUIRED',
  TOO_MANY_REQUESTS: 'RATE_LIMITED',
  CLIENT_CLOSED_REQUEST: 'CLIENT_CLOSED_REQUEST',
});

/**
 * Returns `true` when `code` is a 5xx server-side tRPC error code.
 */
export function isServerTrpcErrorCode(code: TRPC_ERROR_CODE_KEY): boolean {
  return SERVER_ERROR_TRPC_CODES.has(code);
}

/**
 * Enriched `data` payload returned in tRPC error responses formatted by {@link createTrpcErrorFormatter}.
 */
export interface StandardTrpcErrorData extends TRPCDefaultErrorData {
  readonly code: TRPC_ERROR_CODE_KEY;
  readonly httpStatus: number;
  readonly path?: string;
  readonly stack?: string;
  readonly appCode?: string;
  readonly requestId?: string;
  readonly retryable?: boolean;
  readonly retryAfterSeconds?: number;
  readonly errors?: readonly ValidationIssue[];
}

/**
 * Wire error shape produced by {@link createTrpcErrorFormatter}.
 */
export interface StandardTrpcErrorShape extends TRPCErrorShape<StandardTrpcErrorData> {
  readonly message: string;
  readonly code: TRPC_ERROR_CODE_NUMBER;
  readonly data: StandardTrpcErrorData;
}

export interface TrpcErrorFormatterOptions<TContext = unknown> {
  /** Whether to include `data.stack` in wire responses (`false` by default). */
  readonly includeStack?: boolean;
  /** Optional callback to resolve the current request correlation ID (falls back to `ctx.requestId`). */
  readonly resolveRequestId?: (ctx: TContext | undefined) => string | undefined;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidationIssue(value: unknown): value is ValidationIssue {
  if (!isObjectRecord(value)) {
    return false;
  }
  return (
    typeof value.message === 'string' &&
    (value.path === undefined || typeof value.path === 'string')
  );
}

/**
 * Runtime type guard validating whether an unknown value (such as `TRPCClientError.data`)
 * conforms to the {@link StandardTrpcErrorData} wire payload produced by {@link createTrpcErrorFormatter}.
 */
export function isStandardTrpcErrorData(
  value: unknown,
): value is StandardTrpcErrorData {
  if (!isObjectRecord(value)) {
    return false;
  }
  if (
    typeof value.code !== 'string' ||
    !Object.prototype.hasOwnProperty.call(
      DEFAULT_APP_CODE_BY_TRPC_CODE,
      value.code,
    )
  ) {
    return false;
  }
  if (
    typeof value.httpStatus !== 'number' ||
    !Number.isInteger(value.httpStatus) ||
    value.httpStatus < 100 ||
    value.httpStatus > 599
  ) {
    return false;
  }
  if (value.path !== undefined && typeof value.path !== 'string') {
    return false;
  }
  if (value.stack !== undefined && typeof value.stack !== 'string') {
    return false;
  }
  if (value.appCode !== undefined && typeof value.appCode !== 'string') {
    return false;
  }
  if (value.requestId !== undefined && typeof value.requestId !== 'string') {
    return false;
  }
  if (value.retryable !== undefined && typeof value.retryable !== 'boolean') {
    return false;
  }
  if (
    value.retryAfterSeconds !== undefined &&
    (typeof value.retryAfterSeconds !== 'number' ||
      !Number.isFinite(value.retryAfterSeconds))
  ) {
    return false;
  }
  if (
    value.errors !== undefined &&
    (!Array.isArray(value.errors) ||
      !value.errors.every(item => isValidationIssue(item)))
  ) {
    return false;
  }
  return true;
}

function resolveContextRequestId<TContext>(
  ctx: TContext | undefined,
  options?: TrpcErrorFormatterOptions<TContext>,
): string | undefined {
  const fromCallback = sanitizeRequestId(options?.resolveRequestId?.(ctx));
  if (fromCallback !== undefined) {
    return fromCallback;
  }
  if (
    isObjectRecord(ctx) &&
    'requestId' in ctx &&
    typeof ctx.requestId === 'string'
  ) {
    return sanitizeRequestId(ctx.requestId);
  }
  return undefined;
}

/**
 * Formats a tRPC error shape with strict 5xx / `expose: false` masking, stack stripping,
 * correlation `requestId` attachment, and normalized 4xx `ValidationIssue[]` extraction.
 */
export function formatStandardTrpcErrorShape<TContext = unknown>(
  opts: {
    readonly error: TRPCError;
    readonly type: ProcedureType | 'unknown';
    readonly path: string | undefined;
    readonly input: unknown;
    readonly ctx: TContext | undefined;
    readonly shape: TRPCDefaultErrorShape;
  },
  options?: TrpcErrorFormatterOptions<TContext>,
): StandardTrpcErrorShape {
  const {error, path, ctx, shape} = opts;
  const trpcCode = shape.data.code;
  const httpStatus = shape.data.httpStatus;
  const isServerError = httpStatus >= 500 || isServerTrpcErrorCode(trpcCode);

  const cause = error.cause;
  const domainError = isBaseError(cause) ? cause : undefined;
  const mappedMeta = getTrpcErrorMetadata(error);

  const rawValidationIssues = isServerError
    ? undefined
    : (domainError?.issues ??
      mappedMeta?.errors ??
      extractValidationIssues(cause));
  const validationIssues =
    rawValidationIssues !== undefined && rawValidationIssues.length > 0
      ? rawValidationIssues
      : undefined;

  const isCauseValidationError =
    !isServerError &&
    domainError === undefined &&
    mappedMeta === undefined &&
    extractValidationIssues(cause) !== undefined;

  let wireMessage: string;
  if (domainError !== undefined) {
    wireMessage = domainError.publicMessage;
  } else if (isServerError) {
    wireMessage =
      mappedMeta !== undefined
        ? mappedMeta.expose === true
          ? (mappedMeta.publicMessage ?? shape.message)
          : (mappedMeta.publicMessage ??
            DEFAULT_PUBLIC_MESSAGE_BY_TRPC_CODE[trpcCode])
        : DEFAULT_PUBLIC_MESSAGE_BY_TRPC_CODE[trpcCode];
  } else if (mappedMeta !== undefined) {
    wireMessage =
      mappedMeta.expose === false
        ? (mappedMeta.publicMessage ??
          DEFAULT_PUBLIC_MESSAGE_BY_TRPC_CODE[trpcCode])
        : (mappedMeta.publicMessage ?? shape.message);
  } else if (isCauseValidationError) {
    const causeMessage = cause instanceof Error ? cause.message : undefined;
    wireMessage =
      causeMessage !== undefined && error.message === causeMessage
        ? 'Input validation failed'
        : shape.message;
  } else {
    wireMessage = shape.message;
  }

  const appCode =
    domainError?.code ??
    mappedMeta?.appCode ??
    (rawValidationIssues !== undefined
      ? 'VALIDATION_FAILED'
      : DEFAULT_APP_CODE_BY_TRPC_CODE[trpcCode]);

  const retryable =
    domainError?.retryable ??
    mappedMeta?.retryable ??
    DEFAULT_RETRYABLE_TRPC_CODES.has(trpcCode);

  const retryAfterSeconds =
    domainError?.retryAfterSeconds ?? mappedMeta?.retryAfterSeconds;
  const requestId = resolveContextRequestId(ctx, options);
  const resolvedPath = shape.data.path ?? path;

  const data: StandardTrpcErrorData = {
    code: trpcCode,
    httpStatus,
    ...(resolvedPath !== undefined ? {path: resolvedPath} : {}),
    ...(options?.includeStack === true && typeof error.stack === 'string'
      ? {stack: error.stack}
      : {}),
    appCode,
    ...(requestId !== undefined ? {requestId} : {}),
    retryable,
    ...(retryAfterSeconds !== undefined ? {retryAfterSeconds} : {}),
    ...(validationIssues !== undefined ? {errors: validationIssues} : {}),
  };

  return {
    ...shape,
    message: wireMessage,
    data,
  };
}

/**
 * Creates a reusable, framework-agnostic tRPC v11 `errorFormatter`.
 */
export function createTrpcErrorFormatter<TContext = unknown>(
  options?: TrpcErrorFormatterOptions<TContext>,
): TRPCErrorFormatter<TContext, StandardTrpcErrorShape> {
  return opts => formatStandardTrpcErrorShape(opts, options);
}
