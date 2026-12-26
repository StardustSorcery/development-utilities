import '@testing-library/jest-dom/vitest';
import userEvent from '@testing-library/user-event';
import {useState, type ReactElement} from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {renderExampleWebApp} from './test-trpc-harness.js';

function UnstableTaskWidget({
  armed,
  onDisarm,
}: {
  readonly armed: boolean;
  readonly onDisarm: () => void;
}): ReactElement {
  const [shouldCrash, setShouldCrash] = useState(false);

  if (armed && shouldCrash) {
    throw new Error('Widget render pipeline crashed');
  }

  return (
    <div>
      <p data-testid="widget-healthy">Task analytics widget healthy</p>
      <button
        type="button"
        onClick={() => {
          setShouldCrash(true);
        }}
      >
        Simulate render crash
      </button>
      <button
        type="button"
        onClick={() => {
          onDisarm();
        }}
      >
        Disarm crash
      </button>
    </div>
  );
}

describe('example-web AppErrorBoundary + AppErrorFallback integration', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('catches component render crashes, emits structured error records into logs, renders AppErrorFallback, and recovers on reset()', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {
      // Silence React's expected caught-error DevTools console output during boundary assertions.
    });

    const user = userEvent.setup();
    let armed = true;

    const {logs, getByRole, getByTestId, queryByTestId} = renderExampleWebApp({
      ui: (
        <UnstableTaskWidget
          armed={armed}
          onDisarm={() => {
            armed = false;
          }}
        />
      ),
      appCoreOptions: {
        boundaryName: 'ExampleWebRootBoundary',
        onReset: () => {
          armed = false;
        },
      },
    });

    expect(getByTestId('widget-healthy')).toHaveTextContent(
      'Task analytics widget healthy',
    );

    // Trigger render crash
    await user.click(getByRole('button', {name: 'Simulate render crash'}));

    expect(queryByTestId('widget-healthy')).not.toBeInTheDocument();
    expect(
      getByRole('alert', {name: 'Application error fallback'}),
    ).toBeInTheDocument();
    expect(getByTestId('error-boundary-message')).toHaveTextContent(
      'Widget render pipeline crashed',
    );

    expect(logs).toContainEqual(
      expect.objectContaining({
        level: 'error',
        message: 'React component error',
        attributes: expect.objectContaining({
          service: 'example-web',
          boundary: 'ExampleWebRootBoundary',
          componentStack: expect.any(String) as unknown,
        }) as unknown,
        error: expect.objectContaining({
          type: 'Error',
          message: 'Widget render pipeline crashed',
        }) as unknown,
      }),
    );

    // Click "Retry render" -> triggers boundary reset() -> onReset disarms -> fresh healthy render
    await user.click(getByRole('button', {name: 'Retry render'}));

    expect(getByTestId('widget-healthy')).toHaveTextContent(
      'Task analytics widget healthy',
    );
  });
});
