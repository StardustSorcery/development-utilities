import {
  DEFAULT_MAX_REQUEST_ID_LENGTH,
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
import {AsyncResource} from 'node:async_hooks';
import {
  RESPONSE_REQUEST_ID_HEADER,
  type HttpRequestLike,
  type HttpResponseLike,
  type RequestContextOptions,
} from './request-context-module.options.js';

const ATTACHED_CONTEXT_SYMBOL = Symbol.for(
  '@stardustsorcery/nestjs-http-request-context',
);
const BOUND_EMIT_SYMBOL = Symbol.for(
  '@stardustsorcery/nestjs-lib-appcore/boundEmit',
);

export function assertValidRequestContextOptions(
  options?: RequestContextOptions,
): number {
  const maxLength =
    options?.maxRequestIdLength ?? DEFAULT_MAX_REQUEST_ID_LENGTH;
  if (!Number.isInteger(maxLength) || maxLength < 1) {
    throw new RangeError(
      `Invalid maxRequestIdLength ${String(maxLength)}: must be a positive integer.`,
    );
  }
  return maxLength;
}

interface EmitterLike {
  emit?: (...args: unknown[]) => boolean;
}

function bindEmitterToAsyncResource(
  target: object,
  asyncResource: AsyncResource,
): void {
  const emitter = target as EmitterLike & Record<symbol, unknown>;
  if (
    typeof emitter.emit !== 'function' ||
    emitter[BOUND_EMIT_SYMBOL] === true
  ) {
    return;
  }
  const originalEmit = emitter.emit.bind(emitter);
  emitter.emit = asyncResource.bind(originalEmit);
  Object.defineProperty(emitter, BOUND_EMIT_SYMBOL, {
    value: true,
    enumerable: false,
    configurable: true,
  });
}

/**
 * Resolves (or reuses an already-attached) {@link RequestContext} (`requestId` + optional W3C `trace`)
 * for an HTTP request/response pair, normalizes `req.headers['x-request-id']`, and echoes `X-Request-Id` on `res`.
 */
export function ensureHttpRequestContext(
  req: HttpRequestLike,
  res?: HttpResponseLike,
  options?: RequestContextOptions,
): RequestContext {
  const maxLength = assertValidRequestContextOptions(options);
  const active = getRequestContext();
  const reqRecord = req as HttpRequestLike & Record<symbol, unknown>;
  const existing = reqRecord[ATTACHED_CONTEXT_SYMBOL] as
    RequestContext | undefined;

  if (active !== undefined) {
    if (existing === undefined) {
      Object.defineProperty(reqRecord, ATTACHED_CONTEXT_SYMBOL, {
        value: active,
        enumerable: false,
        configurable: true,
      });
    }
    if (res !== undefined && !res.headersSent) {
      res.setHeader(RESPONSE_REQUEST_ID_HEADER, active.requestId);
    }
    return active;
  }

  if (existing !== undefined) {
    if (res !== undefined && !res.headersSent) {
      res.setHeader(RESPONSE_REQUEST_ID_HEADER, existing.requestId);
    }
    return existing;
  }

  const rawHeader =
    (options?.trustIncomingHeader ?? true)
      ? req.headers[REQUEST_ID_HEADER]
      : undefined;
  const requestId = resolveRequestId(rawHeader, {
    maxLength,
    ...(options?.generateRequestId !== undefined
      ? {generate: options.generateRequestId}
      : {}),
  });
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

/**
 * Ensures an HTTP {@link RequestContext} (`x-request-id` resolution + W3C `traceparent` parsing + `X-Request-Id` echo)
 * and executes `callback` inside `@stardustsorcery/nestjs-lib-common`'s `AsyncLocalStorage` with `AsyncResource`
 * binding on `req`/`res` so streamed `express.json()` bodies and response events preserve the active store.
 */
export function runInHttpRequestContext<T>(
  req: HttpRequestLike,
  res: HttpResponseLike | undefined,
  callback: () => T,
  options?: RequestContextOptions,
): T {
  const context = ensureHttpRequestContext(req, res, options);
  if (getRequestContext()?.requestId === context.requestId) {
    return callback();
  }
  return runWithRequestContext(context, () => {
    const asyncResource = new AsyncResource('AppCoreRequestContext');
    bindEmitterToAsyncResource(req, asyncResource);
    if (res !== undefined) {
      bindEmitterToAsyncResource(res, asyncResource);
    }
    return callback();
  });
}
