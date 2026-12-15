import {Injectable} from '@nestjs/common';
import {
  DEFAULT_MAX_REQUEST_ID_LENGTH,
  REQUEST_ID_HEADER,
  resolveRequestId,
  type RequestContext,
} from '@stardustsorcery/lib-common';
import {AsyncLocalStorage, AsyncResource} from 'node:async_hooks';
import {
  RESPONSE_REQUEST_ID_HEADER,
  type HttpRequestLike,
  type HttpResponseLike,
  type RequestContextOptions,
} from './request-context-module.options.js';

const STORAGE_GLOBAL_KEY = Symbol.for(
  '@stardustsorcery/nestjs-lib-appcore/requestContextStorage',
);
const ATTACHED_CONTEXT_SYMBOL = Symbol.for(
  '@stardustsorcery/nestjs-lib-appcore/attachedRequestContext',
);
const BOUND_EMIT_SYMBOL = Symbol.for(
  '@stardustsorcery/nestjs-lib-appcore/boundEmit',
);

interface GlobalWithRequestContextStorage {
  [STORAGE_GLOBAL_KEY]?: AsyncLocalStorage<RequestContext>;
}

function getSharedRequestContextStorage(): AsyncLocalStorage<RequestContext> {
  const host = globalThis as GlobalWithRequestContextStorage;
  host[STORAGE_GLOBAL_KEY] ??= new AsyncLocalStorage<RequestContext>();
  return host[STORAGE_GLOBAL_KEY];
}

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
 * Returns the active {@link RequestContext} from `AsyncLocalStorage`, or `undefined` when outside a context.
 */
export function getRequestContext(): RequestContext | undefined {
  return getSharedRequestContextStorage().getStore();
}

/**
 * Returns the active correlation `requestId` from `AsyncLocalStorage`, or `undefined` when outside a context.
 */
export function getRequestId(): string | undefined {
  return getSharedRequestContextStorage().getStore()?.requestId;
}

/**
 * Runs `callback` inside an `AsyncLocalStorage` scope populated with `context`.
 */
export function runWithRequestContext<T>(
  context: RequestContext,
  callback: () => T,
): T {
  const frozen: RequestContext = Object.freeze({requestId: context.requestId});
  return getSharedRequestContextStorage().run(frozen, callback);
}

/**
 * Resolves (or reuses an already-attached) {@link RequestContext} for an HTTP request/response pair,
 * normalizes `req.headers['x-request-id']`, and echoes `X-Request-Id` on the response when unset.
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

  req.headers[REQUEST_ID_HEADER] = requestId;
  if (res !== undefined && !res.headersSent) {
    res.setHeader(RESPONSE_REQUEST_ID_HEADER, requestId);
  }

  const context: RequestContext = Object.freeze({requestId});
  Object.defineProperty(reqRecord, ATTACHED_CONTEXT_SYMBOL, {
    value: context,
    enumerable: false,
    configurable: true,
  });
  return context;
}

/**
 * Ensures an HTTP {@link RequestContext} (`x-request-id` resolution + `X-Request-Id` response echo)
 * and executes `callback` inside `AsyncLocalStorage` with `AsyncResource` binding on `req`/`res`
 * so streamed `express.json()` bodies and response events preserve the active store.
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

/**
 * NestJS DI service providing access to the current `AsyncLocalStorage`-backed {@link RequestContext}
 * across HTTP transports (REST, tRPC, health probes) and background/CLI tasks via {@link RequestContextService.run}.
 */
@Injectable()
export class RequestContextService {
  /** Returns the active {@link RequestContext}, or `undefined` when outside a request/task scope. */
  getContext(): RequestContext | undefined {
    return getRequestContext();
  }

  /** Returns the active correlation `requestId`, or `undefined` when outside a request/task scope. */
  getRequestId(): string | undefined {
    return getRequestId();
  }

  /** Executes `callback` inside a new {@link RequestContext} `AsyncLocalStorage` scope. */
  run<T>(context: RequestContext, callback: () => T): T {
    return runWithRequestContext(context, callback);
  }
}
