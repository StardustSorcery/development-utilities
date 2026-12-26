import type {Logger} from '@stardustsorcery/lib-common';
import type {ReactErrorInfoLike} from '@stardustsorcery/vite-react-lib-common';
import {
  render,
  type RenderOptions,
  type RenderResult,
} from '@testing-library/react';
import {createElement, type ReactElement, type ReactNode} from 'react';
import type {AppErrorBoundaryFallbackProps} from '../error-boundary/app-error-boundary.js';
import {AppCoreProvider} from '../provider/app-core-provider.js';
import {
  createTestWebLogger,
  getRegisteredTestLoggerRecords,
  type CreateTestWebLoggerOptions,
  type TestWebLogRecord,
} from './create-test-web-logger.js';

/**
 * Options accepted by {@link renderWithAppCore}, extending React Testing Library's `RenderOptions`.
 */
export interface RenderWithAppCoreOptions extends Omit<
  RenderOptions,
  'queries'
> {
  /**
   * Optional custom `@stardustsorcery/lib-common` {@link Logger} injected into `AppCoreProvider`.
   * Defaults to a fresh silent in-memory logger created via {@link createTestWebLogger}.
   */
  readonly logger?: Logger;
  /**
   * Options forwarded to {@link createTestWebLogger} when `logger` is omitted.
   */
  readonly loggerOptions?: CreateTestWebLoggerOptions;
  /**
   * Custom fallback UI or render callback forwarded to `AppCoreProvider`'s root `AppErrorBoundary`.
   */
  readonly fallback?:
    ReactNode | ((props: AppErrorBoundaryFallbackProps) => ReactNode);
  /**
   * Logical boundary identifier forwarded to `AppCoreProvider`'s root `AppErrorBoundary`.
   */
  readonly boundaryName?: string;
  /**
   * Dependency values forwarded to `AppCoreProvider`'s root `AppErrorBoundary`.
   */
  readonly resetKeys?: readonly unknown[];
  /**
   * Optional observer invoked when `AppCoreProvider`'s root `AppErrorBoundary` catches a render error.
   */
  readonly onError?: (error: unknown, errorInfo: ReactErrorInfoLike) => void;
  /**
   * Optional callback invoked when `AppCoreProvider`'s root `AppErrorBoundary` resets.
   */
  readonly onReset?: () => void;
}

/**
 * React Testing Library `RenderResult` augmented with the active `logger` and captured `logs`.
 */
export interface RenderWithAppCoreResult extends RenderResult {
  /** Active `@stardustsorcery/lib-common` {@link Logger} provided to the rendered component tree. */
  readonly logger: Logger;
  /**
   * Live read-only array of structured {@link TestWebLogRecord} entries captured when using
   * the default test logger (or a `logger` created via {@link createTestWebLogger}).
   */
  readonly logs: readonly TestWebLogRecord[];
}

const EMPTY_FROZEN_LOGS: readonly TestWebLogRecord[] = Object.freeze([]);

/**
 * Wraps `@testing-library/react`'s `render` with {@link AppCoreProvider} and a silent in-memory
 * structured {@link createTestWebLogger} (preserving any inner `options.wrapper` providers),
 * returning `{ ...renderResult, logger, logs }`.
 */
export function renderWithAppCore(
  ui: ReactNode,
  options?: RenderWithAppCoreOptions,
): RenderWithAppCoreResult {
  const {
    logger: customLogger,
    loggerOptions,
    fallback,
    boundaryName,
    resetKeys,
    onError,
    onReset,
    wrapper: InnerWrapper,
    ...rtlOptions
  } = options ?? {};

  let logger: Logger;
  let logs: readonly TestWebLogRecord[];

  if (customLogger !== undefined) {
    logger = customLogger;
    logs =
      getRegisteredTestLoggerRecords(customLogger)?.records ??
      EMPTY_FROZEN_LOGS;
  } else {
    const suite = createTestWebLogger(loggerOptions);
    logger = suite.logger;
    logs = suite.records;
  }

  function AppCoreTestWrapper({
    children,
  }: {
    readonly children: ReactNode;
  }): ReactElement {
    const content =
      InnerWrapper !== undefined
        ? createElement(InnerWrapper, null, children)
        : children;

    return createElement(
      AppCoreProvider,
      {
        logger,
        ...(fallback !== undefined ? {fallback} : {}),
        ...(boundaryName !== undefined ? {boundaryName} : {}),
        ...(resetKeys !== undefined ? {resetKeys} : {}),
        ...(onError !== undefined ? {onError} : {}),
        ...(onReset !== undefined ? {onReset} : {}),
      },
      content,
    );
  }

  const renderResult = render(ui, {
    ...rtlOptions,
    wrapper: AppCoreTestWrapper,
  });

  return {
    ...renderResult,
    logger,
    logs,
  };
}
