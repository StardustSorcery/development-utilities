import type {
  ActiveLogLevel,
  LogAttributes,
  Logger,
} from '@stardustsorcery/lib-common';

/**
 * Structural contract compatible with React `ErrorInfo` (`componentDidCatch`) and
 * React 19 `react-dom/client` `RootOptions` / `HydrationOptions` error callbacks.
 */
export interface ReactErrorInfoLike {
  readonly componentStack?: string | null | undefined;
  readonly digest?: string | null | undefined;
  readonly errorBoundary?: unknown;
}

/**
 * React 19 `createRoot` / `hydrateRoot` error callback suite delegating structured
 * exception normalization to `@stardustsorcery/lib-common`.
 */
export interface ReactRootErrorHandlers {
  readonly onUncaughtError: (
    error: unknown,
    errorInfo?: ReactErrorInfoLike,
  ) => void;
  readonly onCaughtError: (
    error: unknown,
    errorInfo?: ReactErrorInfoLike,
  ) => void;
  readonly onRecoverableError: (
    error: unknown,
    errorInfo?: ReactErrorInfoLike,
  ) => void;
}

function defineOwnProperty(
  target: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

function extractFunctionDisplayName(fn: unknown): string | undefined {
  if (typeof fn !== 'function') {
    return undefined;
  }
  const displayName = (fn as {readonly displayName?: unknown}).displayName;
  if (typeof displayName === 'string' && displayName.trim() !== '') {
    return displayName.trim();
  }
  const fnName = fn.name.trim();
  return fnName !== '' && fnName !== 'Object' ? fnName : undefined;
}

function resolveErrorBoundaryName(errorBoundary: unknown): string | undefined {
  if (typeof errorBoundary === 'string') {
    const trimmed = errorBoundary.trim();
    return trimmed !== '' ? trimmed : undefined;
  }
  if (typeof errorBoundary === 'function') {
    return extractFunctionDisplayName(errorBoundary);
  }
  if (typeof errorBoundary === 'object' && errorBoundary !== null) {
    const ctor = (errorBoundary as {readonly constructor?: unknown})
      .constructor;
    return extractFunctionDisplayName(ctor);
  }
  return undefined;
}

function emitReactError(
  logger: Logger,
  level: ActiveLogLevel,
  message: string,
  error: unknown,
  errorInfo?: ReactErrorInfoLike,
  attributes?: LogAttributes,
): void {
  if (!logger.isLevelEnabled(level)) {
    return;
  }

  const merged: Record<string, unknown> = {};

  if (attributes !== undefined) {
    for (const [key, value] of Object.entries(attributes)) {
      if (value === undefined || key === 'error') {
        continue;
      }
      defineOwnProperty(merged, key, value);
    }
  }

  if (
    typeof errorInfo?.componentStack === 'string' &&
    errorInfo.componentStack.trim() !== '' &&
    !('componentStack' in merged)
  ) {
    defineOwnProperty(merged, 'componentStack', errorInfo.componentStack);
  }

  if (
    typeof errorInfo?.digest === 'string' &&
    errorInfo.digest.trim() !== '' &&
    !('digest' in merged)
  ) {
    defineOwnProperty(merged, 'digest', errorInfo.digest);
  }

  const boundaryName = resolveErrorBoundaryName(errorInfo?.errorBoundary);
  if (boundaryName !== undefined && !('errorBoundary' in merged)) {
    defineOwnProperty(merged, 'errorBoundary', boundaryName);
  }

  defineOwnProperty(merged, 'error', error ?? String(error));
  logger[level](message, merged);
}

/**
 * Logs a React `ErrorBoundary` (`componentDidCatch`) exception through `@stardustsorcery/lib-common`,
 * delegating 100% of `Error` / `BaseError` / `cause` normalization to core `serializeError`.
 */
export function logReactError(
  logger: Logger,
  error: unknown,
  errorInfo?: ReactErrorInfoLike,
  attributes?: LogAttributes,
): void {
  emitReactError(
    logger,
    'error',
    'React component error',
    error,
    errorInfo,
    attributes,
  );
}

/**
 * Creates React 19 `createRoot` / `hydrateRoot` error handlers (`onUncaughtError`, `onCaughtError`,
 * `onRecoverableError`) wired onto a `@stardustsorcery/lib-common` {@link Logger}.
 */
export function createReactRootErrorHandlers(
  logger: Logger,
  bindings?: LogAttributes,
): ReactRootErrorHandlers {
  return Object.freeze({
    onUncaughtError(error: unknown, errorInfo?: ReactErrorInfoLike): void {
      emitReactError(
        logger,
        'error',
        'Uncaught React error',
        error,
        errorInfo,
        bindings,
      );
    },
    onCaughtError(error: unknown, errorInfo?: ReactErrorInfoLike): void {
      emitReactError(
        logger,
        'error',
        'Caught React error',
        error,
        errorInfo,
        bindings,
      );
    },
    onRecoverableError(error: unknown, errorInfo?: ReactErrorInfoLike): void {
      emitReactError(
        logger,
        'warn',
        'Recoverable React error',
        error,
        errorInfo,
        bindings,
      );
    },
  });
}
