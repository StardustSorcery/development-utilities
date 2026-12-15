import {extractUrlPathname} from '@stardustsorcery/lib-common';
import {
  createMappedTrpcError,
  type TrpcErrorMapper,
} from '@stardustsorcery/lib-trpc';
import {
  classifyBodyParserError,
  formatRetryAfterHeader,
  runInHttpRequestContext,
  type HttpRequestLike,
  type HttpResponseLike,
} from '@stardustsorcery/nestjs-lib-appcore';
import {
  getErrorShape,
  transformTRPCResponse,
  type AnyRouter,
  type TRPCDefaultErrorShape,
  type TRPCError,
  type TRPCRootConfig,
} from '@trpc/server';
import {getHTTPStatusCodeFromError} from '@trpc/server/http';
import {TRPC_ERROR_CODES_BY_KEY} from '@trpc/server/rpc';
import {
  mapNestExceptionToTrpcError,
  resolveTrpcRetryAfterSeconds,
} from './nestjs-http-exception.mapper.js';

export interface TrpcExpressErrorRequestLike extends HttpRequestLike {
  readonly path?: string;
}

export interface TrpcExpressErrorResponseLike extends HttpResponseLike {
  statusCode?: number;
  end(chunk?: string): unknown;
}

export interface CreateTrpcExpressErrorMiddlewareOptions {
  readonly router: AnyRouter;
  readonly mapError?: TrpcErrorMapper | undefined;
  readonly notifyError: (opts: {
    readonly error: TRPCError;
    readonly path: string | undefined;
    readonly req: TrpcExpressErrorRequestLike;
  }) => void;
}

type SafeRootTypes = {
  ctx: object;
  meta: object;
  errorShape: TRPCDefaultErrorShape;
  transformer: boolean;
};

const FALLBACK_ERROR_BODY = JSON.stringify({
  error: {
    message: 'Internal server error',
    code: TRPC_ERROR_CODES_BY_KEY.INTERNAL_SERVER_ERROR,
    data: {
      code: 'INTERNAL_SERVER_ERROR',
      httpStatus: 500,
    },
  },
});

/**
 * Translates an upstream Express / `body-parser` middleware error on a tRPC route into a `TRPCError`,
 * delegating transport error detection to `@stardustsorcery/nestjs-lib-appcore`'s {@link classifyBodyParserError}.
 */
export function mapExpressMiddlewareErrorToTrpcError(
  error: unknown,
  customMapper?: TrpcErrorMapper,
): TRPCError {
  const bodyParserError = classifyBodyParserError(error);
  if (bodyParserError !== undefined) {
    return createMappedTrpcError({
      code: bodyParserError.kind,
      message: bodyParserError.detail,
      cause: error,
      appCode: bodyParserError.code,
      expose: true,
      publicMessage: bodyParserError.detail,
      retryable: false,
    });
  }
  return mapNestExceptionToTrpcError(error, customMapper);
}

/**
 * Creates a 4-argument Express error-handling middleware (`(err, req, res, next)`) scoped to the tRPC
 * mount path so pre-tRPC Express errors (such as `express.json()` malformed JSON `400` or `413` body-limit errors)
 * are returned as valid tRPC JSON-RPC error envelopes instead of falling through to NestJS / REST exception filters.
 */
export function createTrpcExpressErrorMiddleware(
  options: CreateTrpcExpressErrorMiddlewareOptions,
): (
  err: unknown,
  req: TrpcExpressErrorRequestLike,
  res: TrpcExpressErrorResponseLike,
  next: (err?: unknown) => void,
) => void {
  // Express identifies error-handling middleware strictly by `fn.length === 4`.
  return function trpcExpressErrorMiddleware(
    err: unknown,
    req: TrpcExpressErrorRequestLike,
    res: TrpcExpressErrorResponseLike,
    _next: (err?: unknown) => void,
  ): void {
    runInHttpRequestContext(req, res, () => {
      const trpcError = mapExpressMiddlewareErrorToTrpcError(
        err,
        options.mapError,
      );
      const pathname = extractUrlPathname(req.path ?? req.url);
      const segment = pathname.slice(pathname.lastIndexOf('/') + 1);
      const path = segment !== '' ? segment : undefined;

      options.notifyError({error: trpcError, path, req});

      if (res.headersSent) {
        res.end();
        return;
      }

      let httpStatus = getHTTPStatusCodeFromError(trpcError);
      let payload = FALLBACK_ERROR_BODY;
      try {
        const config = options.router._def
          ._config as TRPCRootConfig<SafeRootTypes>;
        const shape = getErrorShape<SafeRootTypes>({
          config,
          error: trpcError,
          type: 'unknown',
          path,
          input: undefined,
          ctx: undefined,
        });
        payload = JSON.stringify(transformTRPCResponse(config, {error: shape}));
      } catch {
        httpStatus = 500;
      }

      if (
        trpcError.code === 'TOO_MANY_REQUESTS' ||
        trpcError.code === 'SERVICE_UNAVAILABLE'
      ) {
        const retryAfter = formatRetryAfterHeader(
          resolveTrpcRetryAfterSeconds(trpcError),
        );
        if (retryAfter !== undefined) {
          res.setHeader('Retry-After', retryAfter);
        }
      }

      res.statusCode = httpStatus;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      const isHead =
        typeof req.method === 'string' && req.method.toUpperCase() === 'HEAD';
      res.end(isHead ? undefined : payload);
    });
  };
}
