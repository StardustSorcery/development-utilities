import {
  InternalError,
  UpstreamError,
  ValidationError,
} from '@stardustsorcery/lib-common';
import {useLogger} from '@stardustsorcery/vite-react-lib-common';
import '@testing-library/jest-dom/vitest';
import {act} from '@testing-library/react';
import {useEffect, type ReactElement} from 'react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {z} from 'zod';
import {
  createRuntimeConfigContext,
  mountWebApp,
  startWebApp,
} from '../index.js';
import {createTestWebLogger} from '../testing/index.js';

const webConfigSchema = z.object({
  VITE_APP_PROFILE: z.enum(['local', 'dev', 'prod']).default('local'),
  VITE_API_BASE_URL: z.string().min(1).default('/trpc'),
});
type WebConfig = z.output<typeof webConfigSchema>;

const {RuntimeConfigProvider, useRuntimeConfig} =
  createRuntimeConfigContext<WebConfig>({displayName: 'ExampleWebConfig'});

function BootstrappedScreen(): ReactElement {
  const config = useRuntimeConfig();
  const log = useLogger({screen: 'BootstrappedScreen'});

  useEffect(() => {
    log.info('Screen mounted', {profile: config.VITE_APP_PROFILE});
  }, [config.VITE_APP_PROFILE, log]);

  return (
    <main data-testid="bootstrapped-screen">
      {config.VITE_APP_PROFILE}|{config.VITE_API_BASE_URL}
    </main>
  );
}

describe('mountWebApp & startWebApp', () => {
  const activeUnmounts: (() => void)[] = [];

  beforeEach(() => {
    document.body.innerHTML = '<div id="root"></div>';
  });

  afterEach(() => {
    while (activeUnmounts.length > 0) {
      const unmount = activeUnmounts.pop();
      act(() => {
        unmount?.();
      });
    }
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('mounts into default #root, creates Web logger with serviceName & env level, and cleans up on unmount', async () => {
    const {logger, records} = createTestWebLogger({
      bindings: {service: 'portal-web'},
    });

    let mounted!: ReturnType<typeof mountWebApp>;
    await act(async () => {
      mounted = mountWebApp({
        serviceName: 'portal-web',
        logger,
        app: () => <div data-testid="mounted-app">Portal Ready</div>,
      });
      await Promise.resolve();
    });
    activeUnmounts.push(mounted.unmount);

    expect(Object.isFrozen(mounted)).toBe(true);
    expect(
      document.querySelector('[data-testid="mounted-app"]'),
    ).toHaveTextContent('Portal Ready');
    expect(records).toHaveLength(0);

    // Calling unmount() multiple times is idempotent and clears the container
    act(() => {
      mounted.unmount();
      mounted.unmount();
    });
    expect(document.querySelector('[data-testid="mounted-app"]')).toBeNull();
  });

  it('creates a default createWebLogger when logger is omitted and validates non-empty serviceName', async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {
      // Silence DevTools console output from default web logger.
    });

    let mounted!: ReturnType<typeof mountWebApp>;
    await act(async () => {
      mounted = mountWebApp({
        serviceName: 'auto-logger-web',
        env: {DEV: true, MODE: 'development'},
        strictMode: false,
        app: <div data-testid="default-logger-app">OK</div>,
      });
      await Promise.resolve();
    });
    activeUnmounts.push(mounted.unmount);

    expect(mounted.logger.level).toBe('debug');
    expect(
      document.querySelector('[data-testid="default-logger-app"]'),
    ).toHaveTextContent('OK');

    expect(() =>
      mountWebApp({
        serviceName: '   ',
        app: <div />,
      }),
    ).toThrow(RangeError);
  });

  it('throws InternalError when target container selector is missing or invalid', () => {
    document.body.innerHTML = '';

    expect(() =>
      mountWebApp({
        serviceName: 'missing-root-app',
        app: <div />,
      }),
    ).toThrow(InternalError);

    expect(() =>
      mountWebApp({
        serviceName: 'invalid-selector-app',
        container: '[[[invalid-selector',
        app: <div />,
      }),
    ).toThrow(InternalError);
  });

  it('captures global window error & unhandledrejection events and removes listeners on unmount()', async () => {
    const {logger, records, clear} = createTestWebLogger();
    const customContainer = document.createElement('div');
    document.body.appendChild(customContainer);

    let mounted!: ReturnType<typeof mountWebApp>;
    await act(async () => {
      mounted = mountWebApp({
        container: customContainer,
        logger,
        strictMode: false,
        app: <div>Global listener check</div>,
      });
      await Promise.resolve();
    });

    const boom = new Error('Uncaught timer exception');
    window.dispatchEvent(
      new ErrorEvent('error', {
        error: boom,
        message: boom.message,
        filename: 'app.js',
        lineno: 42,
        colno: 7,
      }),
    );

    const rejectionEvent = Object.assign(new Event('unhandledrejection'), {
      reason: new UpstreamError('Async background failure'),
    });
    window.dispatchEvent(rejectionEvent);

    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({
      level: 'error',
      message: 'Uncaught window error',
      attributes: {
        filename: 'app.js',
        lineno: 42,
        colno: 7,
      },
      error: {
        type: 'Error',
        message: 'Uncaught timer exception',
      },
    });
    expect(records[1]).toMatchObject({
      level: 'error',
      message: 'Unhandled promise rejection',
      error: {
        type: 'UpstreamError',
        message: 'Async background failure',
      },
    });

    // Unmounting removes both window listeners (keep a dummy 'error' listener so Vitest's
    // jsdom environment does not re-emit synthetic ErrorEvent as process uncaughtException).
    act(() => {
      mounted.unmount();
    });
    clear();

    const swallowWindowError = (): void => {
      // Prevent Vitest's zero-listener uncaughtException hook during post-unmount verification.
    };
    window.addEventListener('error', swallowWindowError);
    try {
      window.dispatchEvent(
        new ErrorEvent('error', {
          error: new Error('Post-unmount error'),
        }),
      );
      window.dispatchEvent(
        Object.assign(new Event('unhandledrejection'), {
          reason: new Error('Post-unmount rejection'),
        }),
      );
    } finally {
      window.removeEventListener('error', swallowWindowError);
    }

    expect(records).toHaveLength(0);
  });

  it('does not attach window error listeners when captureGlobalErrors is false', async () => {
    const {logger, records} = createTestWebLogger();

    let mounted!: ReturnType<typeof mountWebApp>;
    await act(async () => {
      mounted = mountWebApp({
        logger,
        captureGlobalErrors: false,
        app: <div>No global capture</div>,
      });
      await Promise.resolve();
    });
    activeUnmounts.push(mounted.unmount);

    const swallowWindowError = (): void => {
      // Prevent Vitest's zero-listener uncaughtException hook during verification.
    };
    window.addEventListener('error', swallowWindowError);
    try {
      window.dispatchEvent(
        new ErrorEvent('error', {
          error: new Error('Ignored global error'),
        }),
      );
    } finally {
      window.removeEventListener('error', swallowWindowError);
    }
    expect(records).toHaveLength(0);
  });

  it('wires createReactRootErrorHandlers and AppErrorBoundary fallback for render errors', async () => {
    const {logger, records} = createTestWebLogger();

    function CrashingApp(): ReactElement {
      throw new Error('Root component exploded');
    }

    let mounted!: ReturnType<typeof mountWebApp>;
    await act(async () => {
      mounted = mountWebApp({
        logger,
        strictMode: false,
        fallback: ({error}) => (
          <div data-testid="root-fallback">
            Recovered: {error instanceof Error ? error.message : String(error)}
          </div>
        ),
        app: <CrashingApp />,
      });
      await Promise.resolve();
    });
    activeUnmounts.push(mounted.unmount);

    expect(
      document.querySelector('[data-testid="root-fallback"]'),
    ).toHaveTextContent('Recovered: Root component exploded');
    expect(records.map(record => record.message)).toContain(
      'React component error',
    );
    expect(records.map(record => record.message)).toContain(
      'Caught React error',
    );
  });

  it('bootstraps via startWebApp with runtimeConfig (/config.json + top-level env) and RuntimeConfigProvider', async () => {
    const {logger, records} = createTestWebLogger({
      bindings: {service: 'example-web'},
    });
    const fetchMock = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          VITE_API_BASE_URL: 'https://k8s-configmap.example.com/trpc',
        }),
        {
          status: 200,
          headers: {'content-type': 'application/json'},
        },
      ),
    );

    let running!: Awaited<ReturnType<typeof startWebApp<WebConfig>>>;
    await act(async () => {
      running = await startWebApp({
        serviceName: 'example-web',
        logger,
        strictMode: false,
        env: {
          MODE: 'production',
          PROD: true,
          VITE_APP_PROFILE: 'prod',
        },
        runtimeConfig: {
          schema: webConfigSchema,
          fetch: fetchMock,
        },
        app: ({config}) => (
          <RuntimeConfigProvider config={config}>
            <BootstrappedScreen />
          </RuntimeConfigProvider>
        ),
      });
    });
    activeUnmounts.push(running.unmount);

    expect(Object.isFrozen(running)).toBe(true);
    expect(running.config).toEqual({
      VITE_APP_PROFILE: 'prod',
      VITE_API_BASE_URL: 'https://k8s-configmap.example.com/trpc',
    });
    expect(
      document.querySelector('[data-testid="bootstrapped-screen"]'),
    ).toHaveTextContent('prod|https://k8s-configmap.example.com/trpc');
    expect(records).toContainEqual(
      expect.objectContaining({
        level: 'info',
        message: 'Screen mounted',
        attributes: {
          service: 'example-web',
          screen: 'BootstrappedScreen',
          profile: 'prod',
        },
      }),
    );
  });

  it('supports startWebApp without runtimeConfig (config is undefined)', async () => {
    const {logger} = createTestWebLogger();

    let running!: Awaited<ReturnType<typeof startWebApp>>;
    await act(async () => {
      running = await startWebApp({
        serviceName: 'static-web',
        logger,
        strictMode: false,
        app: ({config}) => (
          <div data-testid="no-config">config:{String(config)}</div>
        ),
      });
    });
    activeUnmounts.push(running.unmount);

    expect(running.config).toBeUndefined();
    expect(
      document.querySelector('[data-testid="no-config"]'),
    ).toHaveTextContent('config:undefined');
  });

  it('logs "Failed to bootstrap web application" with structured error and rethrows when runtimeConfig fails', async () => {
    const {logger, records} = createTestWebLogger({
      bindings: {service: 'failing-web'},
    });

    await expect(
      startWebApp({
        serviceName: 'failing-web',
        logger,
        runtimeConfig: {
          schema: webConfigSchema,
          url: false,
          env: {
            VITE_APP_PROFILE: 'invalid-profile',
          },
        },
        app: <div data-testid="never-mounted">Should not render</div>,
      }),
    ).rejects.toBeInstanceOf(ValidationError);

    expect(document.querySelector('[data-testid="never-mounted"]')).toBeNull();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      level: 'error',
      message: 'Failed to bootstrap web application',
      attributes: {
        service: 'failing-web',
      },
      error: {
        type: 'ValidationError',
        category: 'VALIDATION',
      },
    });
  });
});
