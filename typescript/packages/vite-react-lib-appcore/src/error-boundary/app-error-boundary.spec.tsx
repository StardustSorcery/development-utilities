import {UpstreamError} from '@stardustsorcery/lib-common';
import {
  LoggerProvider,
  useLogger,
} from '@stardustsorcery/vite-react-lib-common';
import '@testing-library/jest-dom/vitest';
import {fireEvent, render, screen} from '@testing-library/react';
import {useState, type ReactElement} from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {AppCoreProvider, AppErrorBoundary} from '../index.js';
import {createTestWebLogger} from '../testing/index.js';

function ExplodingWidget({
  shouldThrow,
  message = 'Widget render failure',
}: {
  readonly shouldThrow: boolean;
  readonly message?: string;
}): ReactElement {
  if (shouldThrow) {
    throw new UpstreamError(message, {code: 'WIDGET_UPSTREAM_DOWN'});
  }
  return <p data-testid="healthy-widget">Widget operational</p>;
}

function LoggerEmitterButton(): ReactElement {
  const log = useLogger({component: 'LoggerEmitterButton'});
  return (
    <button
      type="button"
      onClick={() => {
        log.info('User triggered action', {action: 'ping'});
      }}
    >
      Emit log
    </button>
  );
}

describe('AppErrorBoundary & AppCoreProvider', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs caught render errors via logReactError with boundary metadata and renders the default fallback', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {
      // Silence React's default caught-error console output during error boundary assertions.
    });
    const {logger, records} = createTestWebLogger();
    const onError = vi.fn();

    render(
      <LoggerProvider logger={logger}>
        <AppErrorBoundary boundaryName="CheckoutBoundary" onError={onError}>
          <ExplodingWidget shouldThrow={true} />
        </AppErrorBoundary>
      </LoggerProvider>,
    );

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Something went wrong.',
    );
    expect(onError).toHaveBeenCalledTimes(1);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      level: 'error',
      message: 'React component error',
      attributes: {
        boundary: 'CheckoutBoundary',
      },
      error: {
        type: 'UpstreamError',
        message: 'Widget render failure',
        code: 'WIDGET_UPSTREAM_DOWN',
        category: 'UPSTREAM',
      },
    });
    expect(typeof records[0]?.attributes.componentStack).toBe('string');
  });

  it('supports render-prop fallback with reset() recovery and onReset callback', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {
      // Silence React's default caught-error console output.
    });
    const {logger} = createTestWebLogger();
    const onReset = vi.fn();

    function RecoverableHarness(): ReactElement {
      const [broken, setBroken] = useState(true);
      return (
        <AppErrorBoundary
          logger={logger}
          onReset={() => {
            onReset();
            setBroken(false);
          }}
          fallback={({error, reset}) => (
            <div>
              <span data-testid="fallback-msg">
                {error instanceof Error ? error.message : String(error)}
              </span>
              <button
                type="button"
                onClick={() => {
                  reset();
                }}
              >
                Retry
              </button>
            </div>
          )}
        >
          <ExplodingWidget shouldThrow={broken} message="Temporary outage" />
        </AppErrorBoundary>
      );
    }

    render(<RecoverableHarness />);

    expect(screen.getByTestId('fallback-msg')).toHaveTextContent(
      'Temporary outage',
    );

    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));

    expect(onReset).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('healthy-widget')).toHaveTextContent(
      'Widget operational',
    );
  });

  it('automatically resets when resetKeys change and stays in fallback when resetKeys remain equal', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {
      // Silence React's default caught-error console output.
    });
    const {logger} = createTestWebLogger();

    const {rerender} = render(
      <AppErrorBoundary
        logger={logger}
        resetKeys={['route-a', 1]}
        fallback={<div data-testid="static-fallback">Fallback view</div>}
      >
        <ExplodingWidget shouldThrow={true} />
      </AppErrorBoundary>,
    );

    expect(screen.getByTestId('static-fallback')).toBeInTheDocument();

    // Same resetKeys values -> remains in fallback even if child would no longer throw
    rerender(
      <AppErrorBoundary
        logger={logger}
        resetKeys={['route-a', 1]}
        fallback={<div data-testid="static-fallback">Fallback view</div>}
      >
        <ExplodingWidget shouldThrow={false} />
      </AppErrorBoundary>,
    );
    expect(screen.getByTestId('static-fallback')).toBeInTheDocument();

    // Updated resetKeys -> automatically resets boundary and renders healthy child
    rerender(
      <AppErrorBoundary
        logger={logger}
        resetKeys={['route-b', 1]}
        fallback={<div data-testid="static-fallback">Fallback view</div>}
      >
        <ExplodingWidget shouldThrow={false} />
      </AppErrorBoundary>,
    );
    expect(screen.getByTestId('healthy-widget')).toBeInTheDocument();
  });

  it('composes LoggerProvider and AppErrorBoundary in AppCoreProvider', () => {
    const {logger, records} = createTestWebLogger({
      bindings: {service: 'web-test'},
    });

    render(
      <AppCoreProvider logger={logger}>
        <LoggerEmitterButton />
      </AppCoreProvider>,
    );

    fireEvent.click(screen.getByRole('button', {name: 'Emit log'}));

    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      level: 'info',
      message: 'User triggered action',
      attributes: {
        service: 'web-test',
        component: 'LoggerEmitterButton',
        action: 'ping',
      },
    });
  });

  it('renders safely with default NOOP_LOGGER when AppCoreProvider props are omitted', () => {
    render(
      <AppCoreProvider>
        <LoggerEmitterButton />
      </AppCoreProvider>,
    );

    fireEvent.click(screen.getByRole('button', {name: 'Emit log'}));
    expect(screen.getByRole('button', {name: 'Emit log'})).toBeInTheDocument();
  });
});
