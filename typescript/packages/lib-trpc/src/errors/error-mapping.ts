import {
  isBaseError,
  type ErrorCategory,
  type ValidationIssue,
} from '@stardustsorcery/lib-common';
import {TRPCError, type TRPC_ERROR_CODE_KEY} from '@trpc/server';

const TRPC_ERROR_METADATA_SYMBOL = Symbol.for(
  '@stardustsorcery/lib-trpc/TrpcErrorMetadata',
);

const ERROR_CATEGORY_TO_TRPC_CODE: Readonly<
  Record<ErrorCategory, TRPC_ERROR_CODE_KEY>
> = Object.freeze({
  VALIDATION: 'BAD_REQUEST',
  UNPROCESSABLE: 'UNPROCESSABLE_CONTENT',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  PRECONDITION_FAILED: 'PRECONDITION_FAILED',
  RATE_LIMITED: 'TOO_MANY_REQUESTS',
  TIMEOUT: 'GATEWAY_TIMEOUT',
  UPSTREAM: 'BAD_GATEWAY',
  UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  INTERNAL: 'INTERNAL_SERVER_ERROR',
});

/**
 * Structured metadata carried across `TRPCError` instances created by {@link toTrpcError}
 * or downstream framework mappers so `createTrpcErrorFormatter` can enrich and sanitize wire responses.
 */
export interface TrpcErrorMetadata {
  readonly appCode?: string;
  readonly expose?: boolean;
  readonly publicMessage?: string;
  readonly retryable?: boolean;
  readonly retryAfterSeconds?: number;
  readonly errors?: readonly ValidationIssue[];
}

export interface CreateMappedTrpcErrorOptions extends TrpcErrorMetadata {
  readonly code: TRPC_ERROR_CODE_KEY;
  readonly message: string;
  readonly cause?: unknown;
}

/**
 * Custom exception mapper hook evaluated before fallback `INTERNAL_SERVER_ERROR` wrapping.
 */
export type TrpcErrorMapper = (error: unknown) => TRPCError | undefined;

/**
 * Reads attached {@link TrpcErrorMetadata} from a `TRPCError`, if present.
 */
export function getTrpcErrorMetadata(
  trpcError: TRPCError,
): TrpcErrorMetadata | undefined {
  if (TRPC_ERROR_METADATA_SYMBOL in trpcError) {
    return (trpcError as unknown as Record<symbol, TrpcErrorMetadata>)[
      TRPC_ERROR_METADATA_SYMBOL
    ];
  }
  return undefined;
}

/**
 * Creates a `TRPCError` annotated with structured {@link TrpcErrorMetadata} for downstream wire formatting.
 */
export function createMappedTrpcError(
  options: CreateMappedTrpcErrorOptions,
): TRPCError {
  const trpcError = new TRPCError({
    code: options.code,
    message: options.message,
    ...(options.cause !== undefined ? {cause: options.cause} : {}),
  });

  const metadata: TrpcErrorMetadata = Object.freeze({
    ...(options.appCode !== undefined ? {appCode: options.appCode} : {}),
    ...(options.expose !== undefined ? {expose: options.expose} : {}),
    ...(options.publicMessage !== undefined
      ? {publicMessage: options.publicMessage}
      : {}),
    ...(options.retryable !== undefined ? {retryable: options.retryable} : {}),
    ...(options.retryAfterSeconds !== undefined
      ? {retryAfterSeconds: options.retryAfterSeconds}
      : {}),
    ...(options.errors !== undefined ? {errors: options.errors} : {}),
  });

  Object.defineProperty(trpcError, TRPC_ERROR_METADATA_SYMBOL, {
    value: metadata,
    enumerable: false,
    configurable: true,
    writable: false,
  });

  return trpcError;
}

function isTrpcErrorInstance(value: unknown): value is TRPCError {
  return (
    value instanceof TRPCError ||
    (value instanceof Error &&
      value.name === 'TRPCError' &&
      'code' in value &&
      typeof (value as {code?: unknown}).code === 'string')
  );
}

/**
 * Translates an unknown thrown value into a `TRPCError`, preserving unredacted `message` and `cause`
 * on the server `TRPCError` for `onError` telemetry while recording `expose`/`publicMessage` metadata
 * for wire-level masking.
 */
export function toTrpcError(
  error: unknown,
  customMapper?: TrpcErrorMapper,
): TRPCError {
  if (isTrpcErrorInstance(error)) {
    return error;
  }

  if (customMapper !== undefined) {
    const mapped = customMapper(error);
    if (mapped !== undefined) {
      return mapped;
    }
  }

  if (isBaseError(error)) {
    return createMappedTrpcError({
      code: ERROR_CATEGORY_TO_TRPC_CODE[error.category],
      message: error.message,
      cause: error,
      appCode: error.code,
      expose: error.expose,
      publicMessage: error.publicMessage,
      retryable: error.retryable,
      ...(error.retryAfterSeconds !== undefined
        ? {retryAfterSeconds: error.retryAfterSeconds}
        : {}),
      ...(error.issues !== undefined ? {errors: error.issues} : {}),
    });
  }

  return createMappedTrpcError({
    code: 'INTERNAL_SERVER_ERROR',
    message:
      error instanceof Error && error.message !== ''
        ? error.message
        : 'Internal server error',
    cause: error,
    appCode: 'INTERNAL_ERROR',
    expose: false,
    publicMessage: 'Internal server error',
    retryable: false,
  });
}
