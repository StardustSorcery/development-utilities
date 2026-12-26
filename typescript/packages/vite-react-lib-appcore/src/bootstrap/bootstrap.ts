import {InternalError, type Logger} from '@stardustsorcery/lib-common';
import {
  createReactRootErrorHandlers,
  createWebLogger,
  type ReactErrorInfoLike,
  type ViteEnvLike,
} from '@stardustsorcery/vite-react-lib-common';
import {StrictMode, createElement, type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import type {AppErrorBoundaryFallbackProps} from '../error-boundary/app-error-boundary.js';
import {AppCoreProvider} from '../provider/app-core-provider.js';
import {
  loadWebRuntimeConfig,
  type LoadWebRuntimeConfigOptions,
} from '../runtime-config/load-runtime-config.js';

/**
 * Options accepted by {@link mountWebApp}.
 */
export interface MountWebAppOptions {
  /**
   * Root React node or factory function receiving `{ logger }` to render inside `AppCoreProvider`.
   */
  readonly app: ReactNode | ((ctx: {readonly logger: Logger}) => ReactNode);
  /**
   * Logical service identifier attached to structured logs (`bindings.service` and `resource['service.name']`)
   * when creating a default logger via `createWebLogger`.
   */
  readonly serviceName?: string;
  /**
   * Target DOM `Element` or CSS selector passed to `document.querySelector` (`'#root'` by default).
   *
   * @default '#root'
   */
  readonly container?: Element | string;
  /**
   * Vite `import.meta.env`-compatible object forwarded to `createWebLogger` when `logger` is omitted.
   */
  readonly env?: ViteEnvLike & Readonly<Record<string, unknown>>;
  /**
   * Optional pre-built `@stardustsorcery/lib-common` {@link Logger} instance.
   */
  readonly logger?: Logger;
  /**
   * Custom fallback UI or render callback forwarded to the root `AppErrorBoundary`.
   */
  readonly fallback?:
    ReactNode | ((props: AppErrorBoundaryFallbackProps) => ReactNode);
  /**
   * Optional observer invoked when the root `AppErrorBoundary` catches a render error.
   */
  readonly onError?: (error: unknown, errorInfo: ReactErrorInfoLike) => void;
  /**
   * Whether to wrap the rendered tree in React `<StrictMode>` (`true` by default).
   *
   * @default true
   */
  readonly strictMode?: boolean;
  /**
   * Whether to register `window` `'error'` and `'unhandledrejection'` listeners onto `logger.error`,
   * automatically removing them on `unmount()` (`true` by default).
   *
   * @default true
   */
  readonly captureGlobalErrors?: boolean;
}

/**
 * Handle returned by {@link mountWebApp}.
 */
export interface MountedWebApp {
  /** Active root `@stardustsorcery/lib-common` {@link Logger} instance. */
  readonly logger: Logger;
  /** Unmounts the React root and removes any global `window` error listeners. */
  readonly unmount: () => void;
}

/**
 * Bootstrap context passed to `StartWebAppOptions.app` when provided as a render factory.
 */
export interface WebAppBootstrapContext<TConfig = undefined> {
  /** Validated runtime configuration (`undefined` when `runtimeConfig` is omitted). */
  readonly config: TConfig;
  /** Active root `@stardustsorcery/lib-common` {@link Logger} instance. */
  readonly logger: Logger;
}

/**
 * Options accepted by {@link startWebApp}.
 */
export interface StartWebAppOptions<TConfig = undefined> extends Omit<
  MountWebAppOptions,
  'app'
> {
  /**
   * Root React node or factory function receiving `{ config, logger }` after runtime configuration resolves.
   */
  readonly app:
    ReactNode | ((ctx: WebAppBootstrapContext<TConfig>) => ReactNode);
  /**
   * Optional Standard Schema v1 runtime configuration loader options (`/config.json` + `import.meta.env`).
   * When `runtimeConfig.env` is omitted, `options.env` is automatically used as the fallback `env` layer.
   */
  readonly runtimeConfig?: LoadWebRuntimeConfigOptions<TConfig>;
}

/**
 * Running application handle returned by {@link startWebApp}.
 */
export interface RunningWebApp<TConfig = undefined> extends MountedWebApp {
  /** Validated runtime configuration (`undefined` when `runtimeConfig` was omitted). */
  readonly config: TConfig;
}

function resolveBootstrapLogger(options: {
  readonly logger?: Logger;
  readonly serviceName?: string;
  readonly env?: ViteEnvLike;
}): Logger {
  const rawServiceName = options.serviceName;
  let trimmedServiceName: string | undefined;
  if (rawServiceName !== undefined) {
    trimmedServiceName = rawServiceName.trim();
    if (trimmedServiceName === '') {
      throw new RangeError('Invalid serviceName: must be a non-empty string.');
    }
  }

  if (options.logger !== undefined) {
    return options.logger;
  }

  return createWebLogger({
    ...(options.env !== undefined ? {env: options.env} : {}),
    ...(trimmedServiceName !== undefined
      ? {
          bindings: {service: trimmedServiceName},
          resource: {'service.name': trimmedServiceName},
        }
      : {}),
  });
}

function resolveMountContainer(container?: Element | string): Element {
  if (container !== undefined && typeof container !== 'string') {
    return container;
  }

  const selector = container ?? '#root';
  if (typeof document === 'undefined' || !('querySelector' in document)) {
    throw new InternalError(
      `Failed to mount web application: document.querySelector is unavailable for selector "${selector}".`,
      {
        code: 'MOUNT_CONTAINER_UNAVAILABLE',
      },
    );
  }

  let element: Element | null;
  try {
    element = document.querySelector(selector);
  } catch (cause) {
    throw new InternalError(
      `Failed to mount web application: invalid container selector "${selector}".`,
      {
        code: 'MOUNT_CONTAINER_INVALID_SELECTOR',
        cause,
      },
    );
  }

  if (element === null) {
    throw new InternalError(
      `Failed to mount web application: container matching selector "${selector}" was not found in document.`,
      {
        code: 'MOUNT_CONTAINER_NOT_FOUND',
      },
    );
  }

  return element;
}

function registerGlobalErrorListeners(
  logger: Logger,
): (() => void) | undefined {
  if (
    typeof window === 'undefined' ||
    typeof window.addEventListener !== 'function' ||
    typeof window.removeEventListener !== 'function'
  ) {
    return undefined;
  }

  const handleWindowError = (event: Event): void => {
    const errorEvent = event as Partial<ErrorEvent>;
    const fallbackError: unknown =
      typeof errorEvent.message === 'string' && errorEvent.message.trim() !== ''
        ? new Error(errorEvent.message)
        : event;
    const rawError: unknown = errorEvent.error ?? fallbackError;

    const attributes: Record<string, unknown> = {
      error: rawError,
    };
    if (
      typeof errorEvent.filename === 'string' &&
      errorEvent.filename.trim() !== ''
    ) {
      attributes.filename = errorEvent.filename;
    }
    if (typeof errorEvent.lineno === 'number' && errorEvent.lineno > 0) {
      attributes.lineno = errorEvent.lineno;
    }
    if (typeof errorEvent.colno === 'number' && errorEvent.colno > 0) {
      attributes.colno = errorEvent.colno;
    }

    logger.error('Uncaught window error', attributes);
  };

  const handleUnhandledRejection = (event: Event): void => {
    const reason: unknown =
      'reason' in event ? (event as {readonly reason?: unknown}).reason : event;
    logger.error('Unhandled promise rejection', {
      error: reason ?? String(reason),
    });
  };

  window.addEventListener('error', handleWindowError);
  window.addEventListener('unhandledrejection', handleUnhandledRejection);

  return (): void => {
    window.removeEventListener('error', handleWindowError);
    window.removeEventListener('unhandledrejection', handleUnhandledRejection);
  };
}

/**
 * Synchronously resolves the target DOM container (`'#root'` by default), initializes `createWebLogger`
 * (when `logger` is omitted), wires React 19 `createRoot` error callbacks and global `window` error
 * listeners, and mounts the application inside `<StrictMode><AppCoreProvider>`.
 */
export function mountWebApp(options: MountWebAppOptions): MountedWebApp {
  const logger = resolveBootstrapLogger(options);
  const container = resolveMountContainer(options.container);
  const children =
    typeof options.app === 'function' ? options.app({logger}) : options.app;

  const cleanupGlobalListeners =
    options.captureGlobalErrors !== false
      ? registerGlobalErrorListeners(logger)
      : undefined;

  const root = createRoot(container, {
    ...createReactRootErrorHandlers(logger),
  });

  const providerTree = createElement(
    AppCoreProvider,
    {
      logger,
      ...(options.fallback !== undefined ? {fallback: options.fallback} : {}),
      ...(options.onError !== undefined ? {onError: options.onError} : {}),
    },
    children,
  );

  const rootElement =
    options.strictMode !== false
      ? createElement(StrictMode, null, providerTree)
      : providerTree;

  root.render(rootElement);

  let unmounted = false;
  const unmount = (): void => {
    if (unmounted) {
      return;
    }
    unmounted = true;
    cleanupGlobalListeners?.();
    root.unmount();
  };

  return Object.freeze({
    logger,
    unmount,
  });
}

/**
 * Unified Vite + React composition-root bootstrapper:
 * 1. Creates or reuses the structured Web `Logger` (`bindings.service` & `resource['service.name']`).
 * 2. Loads and validates optional/required runtime configuration via {@link loadWebRuntimeConfig}.
 * 3. Mounts the React tree via {@link mountWebApp}.
 *
 * If runtime configuration loading or mounting fails, emits `logger.error('Failed to bootstrap web application', { error })`
 * and rethrows so startup failures are always observable and never silent.
 */
export function startWebApp<TOutput>(
  options: StartWebAppOptions<Readonly<TOutput>> & {
    readonly runtimeConfig: LoadWebRuntimeConfigOptions<TOutput>;
  },
): Promise<RunningWebApp<Readonly<TOutput>>>;
export function startWebApp(
  options: StartWebAppOptions & {
    readonly runtimeConfig?: undefined;
  },
): Promise<RunningWebApp>;
export function startWebApp<TConfig = undefined>(
  options: StartWebAppOptions<TConfig>,
): Promise<RunningWebApp<TConfig>>;
export async function startWebApp<TConfig = undefined>(
  options: StartWebAppOptions<TConfig>,
): Promise<RunningWebApp<TConfig>> {
  const logger = resolveBootstrapLogger(options);

  try {
    const config = (
      options.runtimeConfig !== undefined
        ? await loadWebRuntimeConfig({
            ...options.runtimeConfig,
            ...(options.runtimeConfig.env === undefined &&
            options.env !== undefined
              ? {env: options.env}
              : {}),
          })
        : undefined
    ) as TConfig;

    const appNode =
      typeof options.app === 'function'
        ? options.app({config, logger})
        : options.app;

    const mounted = mountWebApp({
      ...options,
      logger,
      app: appNode,
    });

    return Object.freeze({
      logger: mounted.logger,
      config,
      unmount: mounted.unmount,
    });
  } catch (error) {
    logger.error('Failed to bootstrap web application', {error});
    throw error;
  }
}
