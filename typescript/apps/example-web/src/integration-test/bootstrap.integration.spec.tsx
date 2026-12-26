import {ValidationError} from '@stardustsorcery/lib-common';
import {startWebApp} from '@stardustsorcery/vite-react-lib-appcore';
import {createTestWebLogger} from '@stardustsorcery/vite-react-lib-appcore/testing';
import '@testing-library/jest-dom/vitest';
import {act, waitFor, within} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createExampleWebStartOptions} from '../bootstrap.js';
import type {WebConfig} from '../config/web-config.js';
import {createInMemoryTrpcBackend} from './test-trpc-harness.js';

describe('example-web startWebApp composition-root bootstrap integration', () => {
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

  it('mounts into #root with url: false (zero-network pre-built static CDN mode), renders tasks, and cleans up on unmount()', async () => {
    const configFetchSpy = vi.fn<typeof globalThis.fetch>();
    const backend = createInMemoryTrpcBackend();
    const {logger, records} = createTestWebLogger({
      bindings: {service: 'example-web'},
    });

    let running!: Awaited<ReturnType<typeof startWebApp<Readonly<WebConfig>>>>;
    await act(async () => {
      running = await startWebApp(
        createExampleWebStartOptions({
          logger,
          strictMode: false,
          configUrl: false,
          configFetch: configFetchSpy,
          trpcFetch: backend.fetch,
          env: {
            MODE: 'production',
            PROD: true,
            VITE_APP_PROFILE: 'prod',
            VITE_APP_TITLE: 'Static CDN Console',
            VITE_API_BASE_URL: '/trpc',
            VITE_DEFAULT_ACTOR_ID: 'cdn-operator',
          },
        }),
      );
    });
    activeUnmounts.push(running.unmount);

    // Zero network requests for /config.json when url: false
    expect(configFetchSpy).not.toHaveBeenCalled();
    expect(running.config).toEqual({
      VITE_APP_PROFILE: 'prod',
      VITE_APP_TITLE: 'Static CDN Console',
      VITE_API_BASE_URL: '/trpc',
      VITE_DEFAULT_ACTOR_ID: 'cdn-operator',
    });

    const rootElement = document.getElementById('root');
    if (rootElement === null) {
      throw new Error('Expected #root element in document');
    }
    const view = within(rootElement);

    expect(
      view.getByRole('heading', {name: 'Static CDN Console'}),
    ).toBeInTheDocument();
    expect(view.getByTestId('runtime-profile')).toHaveTextContent('prod');

    await waitFor(() => {
      expect(
        view.getByRole('heading', {name: 'Tasks (2)'}),
      ).toBeInTheDocument();
    });
    expect(backend.calls).toHaveLength(1);
    expect(backend.calls[0]?.headers.get('x-actor-id')).toBe('cdn-operator');
    expect(records).toContainEqual(
      expect.objectContaining({
        level: 'info',
        message: 'Loaded task board snapshot',
      }),
    );

    // Unmount cleanly removes rendered tree from #root
    act(() => {
      running.unmount();
    });
    expect(rootElement.innerHTML).toBe('');
  });

  it('mounts into #root with /config.json runtime overrides and routes tRPC calls to the overridden VITE_API_BASE_URL', async () => {
    const configFetchMock = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            VITE_APP_PROFILE: 'staging',
            VITE_APP_TITLE: 'Staging ConfigMap Console',
            VITE_API_BASE_URL: 'https://api.staging.example.com/trpc',
            VITE_DEFAULT_ACTOR_ID: 'staging-tester',
          }),
          {
            status: 200,
            headers: {'content-type': 'application/json; charset=utf-8'},
          },
        ),
      );

    const backend = createInMemoryTrpcBackend({endpoint: '/trpc'});
    const {logger} = createTestWebLogger({
      bindings: {service: 'example-web'},
    });

    let running!: Awaited<ReturnType<typeof startWebApp<Readonly<WebConfig>>>>;
    await act(async () => {
      running = await startWebApp(
        createExampleWebStartOptions({
          logger,
          strictMode: false,
          configUrl: '/config.json',
          configFetch: configFetchMock,
          trpcFetch: backend.fetch,
          env: {
            MODE: 'production',
            PROD: true,
            VITE_APP_PROFILE: 'local',
            VITE_APP_TITLE: 'Build-Time Fallback Title',
            VITE_API_BASE_URL: '/trpc',
          },
        }),
      );
    });
    activeUnmounts.push(running.unmount);

    expect(configFetchMock).toHaveBeenCalledTimes(1);
    expect(configFetchMock).toHaveBeenCalledWith('/config.json', {
      cache: 'no-store',
      headers: {accept: 'application/json'},
    });
    expect(running.config).toEqual({
      VITE_APP_PROFILE: 'staging',
      VITE_APP_TITLE: 'Staging ConfigMap Console',
      VITE_API_BASE_URL: 'https://api.staging.example.com/trpc',
      VITE_DEFAULT_ACTOR_ID: 'staging-tester',
    });

    const rootElement = document.getElementById('root');
    if (rootElement === null) {
      throw new Error('Expected #root element in document');
    }
    const view = within(rootElement);

    expect(
      view.getByRole('heading', {name: 'Staging ConfigMap Console'}),
    ).toBeInTheDocument();
    expect(view.getByTestId('runtime-profile')).toHaveTextContent('staging');
    expect(view.getByTestId('runtime-api-url')).toHaveTextContent(
      'https://api.staging.example.com/trpc',
    );

    await waitFor(() => {
      expect(
        view.getByRole('heading', {name: 'Tasks (2)'}),
      ).toBeInTheDocument();
    });

    expect(backend.calls).toHaveLength(1);
    expect(backend.calls[0]?.url).toContain(
      'https://api.staging.example.com/trpc/meta.whoami,tasks.list',
    );
    expect(backend.calls[0]?.headers.get('x-actor-id')).toBe('staging-tester');

    act(() => {
      running.unmount();
    });
    expect(rootElement.innerHTML).toBe('');
  });

  it('falls back gracefully to build-time env when /config.json returns static SPA HTML fallback, and fails fast on invalid schema values', async () => {
    const spaHtmlFallbackFetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        new Response('<!doctype html><html><body>SPA</body></html>', {
          status: 200,
          headers: {'content-type': 'text/html; charset=utf-8'},
        }),
      );

    const backend = createInMemoryTrpcBackend();
    const {logger, records} = createTestWebLogger({
      bindings: {service: 'example-web'},
    });

    let running!: Awaited<ReturnType<typeof startWebApp<Readonly<WebConfig>>>>;
    await act(async () => {
      running = await startWebApp(
        createExampleWebStartOptions({
          logger,
          strictMode: false,
          configUrl: '/config.json',
          configFetch: spaHtmlFallbackFetch,
          trpcFetch: backend.fetch,
          env: {
            MODE: 'development',
            DEV: true,
            VITE_APP_PROFILE: 'dev',
            VITE_APP_TITLE: 'Fallback Env Console',
          },
        }),
      );
    });
    activeUnmounts.push(running.unmount);

    expect(running.config.VITE_APP_PROFILE).toBe('dev');
    const rootElement = document.getElementById('root');
    if (rootElement === null) {
      throw new Error('Expected #root element in document');
    }
    await waitFor(() => {
      expect(
        within(rootElement).getByRole('heading', {name: 'Tasks (2)'}),
      ).toBeInTheDocument();
    });
    act(() => {
      running.unmount();
    });

    // Fail-fast schema validation check
    const failingLoggerSuite = createTestWebLogger({
      bindings: {service: 'example-web'},
    });
    await expect(
      startWebApp(
        createExampleWebStartOptions({
          logger: failingLoggerSuite.logger,
          configUrl: false,
          env: {
            VITE_APP_PROFILE: 'unsupported-profile',
          },
        }),
      ),
    ).rejects.toBeInstanceOf(ValidationError);

    expect(records.length).toBeGreaterThan(0);
    expect(failingLoggerSuite.records).toContainEqual(
      expect.objectContaining({
        level: 'error',
        message: 'Failed to bootstrap web application',
      }),
    );
  });
});
