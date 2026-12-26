import {NOOP_LOGGER} from '@stardustsorcery/lib-common';
import {useLogger} from '@stardustsorcery/vite-react-lib-common';
import '@testing-library/jest-dom/vitest';
import {fireEvent} from '@testing-library/react';
import type {ReactElement, ReactNode} from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {createRuntimeConfigContext} from '../index.js';
import {createTestWebLogger, renderWithAppCore} from './index.js';

const {RuntimeConfigProvider, useRuntimeConfig} = createRuntimeConfigContext<{
  readonly greeting: string;
}>();

function InteractiveGreeting({
  shouldCrash = false,
}: {
  readonly shouldCrash?: boolean;
}): ReactElement {
  const log = useLogger({component: 'InteractiveGreeting'});
  const {greeting} = useRuntimeConfig();

  if (shouldCrash) {
    throw new Error('Greeting crashed');
  }

  return (
    <button
      type="button"
      onClick={() => {
        log.debug('Greeting clicked', {greeting});
      }}
    >
      {greeting}
    </button>
  );
}

describe('createTestWebLogger & renderWithAppCore', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('captures structured records across child loggers silently and clears in place', () => {
    const consoleDebugSpy = vi.spyOn(console, 'debug');
    const consoleInfoSpy = vi.spyOn(console, 'info');

    const suite = createTestWebLogger({
      bindings: {app: 'test-suite'},
      resource: {'service.name': 'test-suite'},
      now: () => 1_700_000_000_000,
    });

    expect(Object.isFrozen(suite)).toBe(true);

    const child = suite.logger.child({module: 'auth'});
    child.debug('Token refreshed', {userId: 'u-1'});

    expect(consoleDebugSpy).not.toHaveBeenCalled();
    expect(consoleInfoSpy).not.toHaveBeenCalled();
    expect(suite.records).toHaveLength(1);
    expect(suite.records[0]).toEqual({
      timestamp: 1_700_000_000_000,
      level: 'debug',
      message: 'Token refreshed',
      attributes: {
        app: 'test-suite',
        module: 'auth',
        userId: 'u-1',
      },
      resource: {
        'service.name': 'test-suite',
      },
    });

    suite.clear();
    expect(suite.records).toHaveLength(0);
  });

  it('wraps RTL render with AppCoreProvider, composes custom wrapper, and live-records logs across interactions & rerender', () => {
    function CustomWrapper({
      children,
    }: {
      readonly children: ReactNode;
    }): ReactElement {
      return (
        <RuntimeConfigProvider config={{greeting: 'Hello AppCore'}}>
          {children}
        </RuntimeConfigProvider>
      );
    }

    const {getByRole, logs, logger, rerender} = renderWithAppCore(
      <InteractiveGreeting />,
      {
        wrapper: CustomWrapper,
        loggerOptions: {
          bindings: {suite: 'integration'},
        },
        fallback: <div role="alert">Custom test fallback</div>,
      },
    );

    expect(logger.level).toBe('debug');
    fireEvent.click(getByRole('button', {name: 'Hello AppCore'}));

    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      level: 'debug',
      message: 'Greeting clicked',
      attributes: {
        suite: 'integration',
        component: 'InteractiveGreeting',
        greeting: 'Hello AppCore',
      },
    });

    // Rerender preserves both AppCoreProvider and custom wrapper
    vi.spyOn(console, 'error').mockImplementation(() => {
      // Silence expected React caught-error console output.
    });
    rerender(<InteractiveGreeting shouldCrash={true} />);

    expect(getByRole('alert')).toHaveTextContent('Custom test fallback');
    expect(logs).toHaveLength(2);
    expect(logs[1]).toMatchObject({
      level: 'error',
      message: 'React component error',
    });
  });

  it('preserves live logs when passing a createTestWebLogger logger and returns empty logs for external NOOP_LOGGER', () => {
    const customSuite = createTestWebLogger();
    const first = renderWithAppCore(
      <RuntimeConfigProvider config={{greeting: 'Custom Suite'}}>
        <InteractiveGreeting />
      </RuntimeConfigProvider>,
      {logger: customSuite.logger},
    );

    fireEvent.click(first.getByRole('button', {name: 'Custom Suite'}));
    expect(first.logs).toBe(customSuite.records);
    expect(first.logs).toHaveLength(1);

    const silent = renderWithAppCore(
      <RuntimeConfigProvider config={{greeting: 'Silent Logger'}}>
        <InteractiveGreeting />
      </RuntimeConfigProvider>,
      {logger: NOOP_LOGGER},
    );

    fireEvent.click(silent.getByRole('button', {name: 'Silent Logger'}));
    expect(silent.logs).toEqual([]);
    expect(Object.isFrozen(silent.logs)).toBe(true);
  });
});
