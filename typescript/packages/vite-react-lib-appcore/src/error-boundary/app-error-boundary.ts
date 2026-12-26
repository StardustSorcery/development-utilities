import type {Logger} from '@stardustsorcery/lib-common';
import {
  logReactError,
  useLogger,
  type ReactErrorInfoLike,
} from '@stardustsorcery/vite-react-lib-common';
import {
  Component,
  createElement,
  type ErrorInfo,
  type ReactElement,
  type ReactNode,
} from 'react';

/**
 * Props passed to a render-prop `fallback` function on {@link AppErrorBoundary}.
 */
export interface AppErrorBoundaryFallbackProps {
  /** Thrown render or lifecycle exception captured by the error boundary. */
  readonly error: unknown;
  /** Resets the error boundary state so descendant components attempt to re-render. */
  readonly reset: () => void;
}

/**
 * Props accepted by {@link AppErrorBoundary}.
 */
export interface AppErrorBoundaryProps {
  /**
   * Explicit `@stardustsorcery/lib-common` {@link Logger} used to emit structured error records.
   * When omitted, `AppErrorBoundary` resolves the nearest `LoggerProvider` logger via `useLogger()`.
   */
  readonly logger?: Logger;
  /**
   * Custom fallback element or render callback displayed when a descendant throws during rendering.
   * Defaults to `<div role="alert">Something went wrong.</div>` when omitted.
   */
  readonly fallback?:
    ReactNode | ((props: AppErrorBoundaryFallbackProps) => ReactNode);
  /**
   * Logical boundary identifier attached as `{ boundary }` on structured error records.
   *
   * @default 'AppErrorBoundary'
   */
  readonly boundaryName?: string;
  /**
   * Dependency values watched while in an error state; when any element changes (`Object.is`),
   * the boundary automatically resets and re-renders `children`.
   */
  readonly resetKeys?: readonly unknown[];
  /**
   * Optional observer invoked after `logReactError` records a caught render exception.
   */
  readonly onError?: (error: unknown, errorInfo: ReactErrorInfoLike) => void;
  /**
   * Optional callback invoked whenever the error boundary resets (via `reset()` or `resetKeys`).
   */
  readonly onReset?: () => void;
  readonly children?: ReactNode;
}

interface InternalAppErrorBoundaryProps extends AppErrorBoundaryProps {
  readonly resolvedLogger: Logger;
}

type AppErrorBoundaryState =
  | {
      readonly hasError: false;
      readonly error: undefined;
    }
  | {
      readonly hasError: true;
      readonly error: unknown;
    };

const INITIAL_BOUNDARY_STATE: AppErrorBoundaryState = Object.freeze({
  hasError: false,
  error: undefined,
});

function haveResetKeysChanged(
  prevKeys?: readonly unknown[],
  nextKeys?: readonly unknown[],
): boolean {
  if (prevKeys === nextKeys) {
    return false;
  }
  if (prevKeys === undefined || nextKeys === undefined) {
    return true;
  }
  if (prevKeys.length !== nextKeys.length) {
    return true;
  }
  for (let i = 0; i < prevKeys.length; i += 1) {
    if (!Object.is(prevKeys[i], nextKeys[i])) {
      return true;
    }
  }
  return false;
}

class AppErrorBoundaryClass extends Component<
  InternalAppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  static displayName = 'AppErrorBoundary';

  override state: AppErrorBoundaryState = INITIAL_BOUNDARY_STATE;

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    return {
      hasError: true,
      error,
    };
  }

  readonly reset = (): void => {
    if (!this.state.hasError) {
      return;
    }
    this.props.onReset?.();
    this.setState(INITIAL_BOUNDARY_STATE);
  };

  override componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    const trimmedBoundary = this.props.boundaryName?.trim();
    const boundary =
      trimmedBoundary !== undefined && trimmedBoundary.length > 0
        ? trimmedBoundary
        : 'AppErrorBoundary';

    logReactError(this.props.resolvedLogger, error, errorInfo, {
      boundary,
    });
    this.props.onError?.(error, errorInfo);
  }

  override componentDidUpdate(prevProps: InternalAppErrorBoundaryProps): void {
    if (
      this.state.hasError &&
      haveResetKeysChanged(prevProps.resetKeys, this.props.resetKeys)
    ) {
      this.reset();
    }
  }

  override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const {fallback} = this.props;
    if (typeof fallback === 'function') {
      return fallback({
        error: this.state.error,
        reset: this.reset,
      });
    }
    if (fallback !== undefined) {
      return fallback;
    }
    return createElement('div', {role: 'alert'}, 'Something went wrong.');
  }
}

/**
 * Standard application React error boundary wired onto `@stardustsorcery/vite-react-lib-common`'s
 * `logReactError` pipeline with `fallback` render-prop `reset()` and `resetKeys` recovery support.
 */
export function AppErrorBoundary(props: AppErrorBoundaryProps): ReactElement {
  const contextLogger = useLogger();
  const resolvedLogger = props.logger ?? contextLogger;

  return createElement(AppErrorBoundaryClass, {
    ...props,
    resolvedLogger,
  });
}
