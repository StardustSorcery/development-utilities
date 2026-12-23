import {
  REQUEST_ID_HEADER,
  TRACEPARENT_HEADER,
  parseW3cTraceparent,
  resolveRequestId,
  type RequestContext,
} from '@stardustsorcery/lib-common';
import {
  getRequestContext,
  runWithRequestContext,
} from '@stardustsorcery/nestjs-lib-common';

const RESPONSE_REQUEST_ID_HEADER = 'X-Request-Id' as const;
const ATTACHED_CONTEXT_SYMBOL = Symbol.for(
  '@stardustsorcery/nestjs-http-request-context',
);

export interface TrpcHttpRequestLike {
  readonly method?: string | undefined;
  readonly url?: string | undefined;
  readonly originalUrl?: string | undefined;
  readonly headers: Record<string, string | string[] | undefined>;
}

export interface TrpcHttpResponseLike {
  readonly headersSent?: boolean | undefined;
  setHeader(name: string, value: string): unknown;
}

export function ensureHttpCorrelationFallback(
  req: TrpcHttpRequestLike,
  res?: TrpcHttpResponseLike,
): RequestContext {
  const active = getRequestContext();
  if (active !== undefined) {
    if (res !== undefined && !res.headersSent) {
      res.setHeader(RESPONSE_REQUEST_ID_HEADER, active.requestId);
    }
    return active;
  }

  const reqRecord = req as TrpcHttpRequestLike & Record<symbol, unknown>;
  const existing = reqRecord[ATTACHED_CONTEXT_SYMBOL] as
    RequestContext | undefined;
  if (existing !== undefined) {
    if (res !== undefined && !res.headersSent) {
      res.setHeader(RESPONSE_REQUEST_ID_HEADER, existing.requestId);
    }
    return existing;
  }

  const requestId = resolveRequestId(req.headers[REQUEST_ID_HEADER]);
  const trace = parseW3cTraceparent(req.headers[TRACEPARENT_HEADER]);
  req.headers[REQUEST_ID_HEADER] = requestId;
  if (res !== undefined && !res.headersSent) {
    res.setHeader(RESPONSE_REQUEST_ID_HEADER, requestId);
  }

  const context: RequestContext = Object.freeze({
    requestId,
    ...(trace !== undefined ? {trace} : {}),
  });
  Object.defineProperty(reqRecord, ATTACHED_CONTEXT_SYMBOL, {
    value: context,
    enumerable: false,
    configurable: true,
  });
  return context;
}

export function runWithHttpCorrelationFallback<T>(
  req: TrpcHttpRequestLike,
  res: TrpcHttpResponseLike | undefined,
  callback: () => T,
): T {
  const context = ensureHttpCorrelationFallback(req, res);
  if (getRequestContext()?.requestId === context.requestId) {
    return callback();
  }
  return runWithRequestContext(context, callback);
}
