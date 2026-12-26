import {NOOP_LOGGER, type Logger} from '@stardustsorcery/lib-common';
import {
  LoggerProvider,
  type ReactErrorInfoLike,
} from '@stardustsorcery/vite-react-lib-common';
import {createElement, type ReactElement, type ReactNode} from 'react';
import {
  AppErrorBoundary,
  type AppErrorBoundaryFallbackProps,
} from '../error-boundary/app-error-boundary.js';

/**
 * Props accepted by {@link AppCoreProvider}.
 */
export interface AppCoreProviderProps {
  /**
   * `@stardustsorcery/lib-common` {@link Logger} distributed through `LoggerProvider`
   * and attached to the root {@link AppErrorBoundary}. Defaults to `NOOP_LOGGER` when omitted.
   */
  readonly logger?: Logger;
  /**
   * Custom fallback UI or render callback forwarded to the root {@link AppErrorBoundary}.
   */
  readonly fallback?:
    ReactNode | ((props: AppErrorBoundaryFallbackProps) => ReactNode);
  /**
   * Optional logical boundary identifier forwarded to {@link AppErrorBoundary} (`'AppErrorBoundary'` by default).
   */
  readonly boundaryName?: string;
  /**
   * Dependency values forwarded to {@link AppErrorBoundary} to automatically reset on change.
   */
  readonly resetKeys?: readonly unknown[];
  /**
   * Optional observer forwarded to {@link AppErrorBoundary} when a render exception is caught.
   */
  readonly onError?: (error: unknown, errorInfo: ReactErrorInfoLike) => void;
  /**
   * Optional callback invoked when the root {@link AppErrorBoundary} resets.
   */
  readonly onReset?: () => void;
  readonly children?: ReactNode;
}

/**
 * Application-layer composition root Provider combining `@stardustsorcery/vite-react-lib-common`'s
 * `LoggerProvider` with {@link AppErrorBoundary}.
 */
export function AppCoreProvider({
  logger = NOOP_LOGGER,
  fallback,
  boundaryName,
  resetKeys,
  onError,
  onReset,
  children,
}: AppCoreProviderProps): ReactElement {
  return createElement(
    LoggerProvider,
    {logger},
    createElement(
      AppErrorBoundary,
      {
        logger,
        ...(fallback !== undefined ? {fallback} : {}),
        ...(boundaryName !== undefined ? {boundaryName} : {}),
        ...(resetKeys !== undefined ? {resetKeys} : {}),
        ...(onError !== undefined ? {onError} : {}),
        ...(onReset !== undefined ? {onReset} : {}),
      },
      children,
    ),
  );
}
