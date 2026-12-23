import {Injectable} from '@nestjs/common';
import type {RequestContext, TraceContext} from '@stardustsorcery/lib-common';
import {AsyncLocalStorage} from 'node:async_hooks';

const STORAGE_GLOBAL_KEY = Symbol.for(
  '@stardustsorcery/nestjs-lib-common/requestContextStorage',
);

interface GlobalWithRequestContextStorage {
  [STORAGE_GLOBAL_KEY]?: AsyncLocalStorage<RequestContext>;
}

function getSharedRequestContextStorage(): AsyncLocalStorage<RequestContext> {
  const host = globalThis as GlobalWithRequestContextStorage;
  host[STORAGE_GLOBAL_KEY] ??= new AsyncLocalStorage<RequestContext>();
  return host[STORAGE_GLOBAL_KEY];
}

function freezeRequestContext(context: RequestContext): RequestContext {
  const frozenTrace: TraceContext | undefined =
    context.trace !== undefined
      ? Object.freeze({
          traceId: context.trace.traceId,
          ...(context.trace.spanId !== undefined
            ? {spanId: context.trace.spanId}
            : {}),
          ...(context.trace.traceFlags !== undefined
            ? {traceFlags: context.trace.traceFlags}
            : {}),
        })
      : undefined;

  return Object.freeze({
    requestId: context.requestId,
    ...(frozenTrace !== undefined ? {trace: frozenTrace} : {}),
  });
}

/**
 * Returns the active transport-agnostic {@link RequestContext} from `AsyncLocalStorage`,
 * or `undefined` when executing outside a request/task scope.
 */
export function getRequestContext(): RequestContext | undefined {
  return getSharedRequestContextStorage().getStore();
}

/**
 * Returns the active correlation `requestId` from `AsyncLocalStorage`,
 * or `undefined` when executing outside a request/task scope.
 */
export function getRequestId(): string | undefined {
  return getSharedRequestContextStorage().getStore()?.requestId;
}

/**
 * Executes `callback` inside an `AsyncLocalStorage` scope populated with an immutable {@link RequestContext}.
 */
export function runWithRequestContext<T>(
  context: RequestContext,
  callback: () => T,
): T {
  return getSharedRequestContextStorage().run(
    freezeRequestContext(context),
    callback,
  );
}

/**
 * Pure, transport-agnostic NestJS DI service providing ambient access to the active
 * `AsyncLocalStorage`-backed {@link RequestContext} across `usecase`, `infra`, and `presentation` layers
 * (HTTP requests, queue workers, cron jobs, CLI tasks, and unit tests).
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

  /** Executes `callback` inside a new immutable {@link RequestContext} `AsyncLocalStorage` scope. */
  run<T>(context: RequestContext, callback: () => T): T {
    return runWithRequestContext(context, callback);
  }
}
