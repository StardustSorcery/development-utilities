import type {AppErrorBoundaryFallbackProps} from '@stardustsorcery/vite-react-lib-appcore';
import type {ReactElement} from 'react';

/**
 * Root & section `AppErrorBoundary` fallback component supporting interactive `reset()` recovery.
 */
export function AppErrorFallback({
  error,
  reset,
}: AppErrorBoundaryFallbackProps): ReactElement {
  const message =
    error instanceof Error && error.message.trim() !== ''
      ? error.message
      : 'An unexpected rendering error occurred.';

  return (
    <section role="alert" aria-label="Application error fallback">
      <h2>Something went wrong</h2>
      <p data-testid="error-boundary-message">{message}</p>
      <button
        type="button"
        onClick={() => {
          reset();
        }}
      >
        Retry render
      </button>
    </section>
  );
}
