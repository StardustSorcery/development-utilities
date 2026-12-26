import '@testing-library/jest-dom/vitest';
import {render, screen} from '@testing-library/react';
import type {ReactElement} from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {createRuntimeConfigContext} from '../index.js';

interface PrimaryWebConfig {
  readonly apiBaseUrl: string;
  readonly profile: 'local' | 'dev' | 'prod';
}

interface AnalyticsConfig {
  readonly endpoint: string;
}

const DefaultConfigSuite = createRuntimeConfigContext<PrimaryWebConfig>();
const {
  RuntimeConfigProvider: DefaultRuntimeConfigProvider,
  useRuntimeConfig: useDefaultRuntimeConfig,
} = DefaultConfigSuite;

const AppWebConfigSuite = createRuntimeConfigContext<PrimaryWebConfig>({
  displayName: 'AppWebConfig',
});
const {
  RuntimeConfigProvider: AppWebConfigProvider,
  useRuntimeConfig: useAppWebConfig,
} = AppWebConfigSuite;

const AnalyticsConfigSuite = createRuntimeConfigContext<AnalyticsConfig>({
  displayName: '  AnalyticsConfigProvider  ',
});

function ConfigConsumer({testId}: {readonly testId: string}): ReactElement {
  const config = useDefaultRuntimeConfig();
  return (
    <div data-testid={testId}>
      {config.profile}:{config.apiBaseUrl}
    </div>
  );
}

function MultiConfigConsumer(): ReactElement {
  const appConfig = useAppWebConfig();
  const analyticsConfig = AnalyticsConfigSuite.useRuntimeConfig();
  return (
    <div data-testid="multi">
      {appConfig.apiBaseUrl}|{analyticsConfig.endpoint}
    </div>
  );
}

function UnmountedDefaultConsumer(): ReactElement {
  useDefaultRuntimeConfig();
  return <span>unreachable</span>;
}

function UnmountedNamedConsumer(): ReactElement {
  useAppWebConfig();
  return <span>unreachable</span>;
}

describe('createRuntimeConfigContext', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns a frozen { RuntimeConfigProvider, useRuntimeConfig } suite with normalized displayNames', () => {
    expect(Object.isFrozen(DefaultConfigSuite)).toBe(true);
    expect(Object.isFrozen(AppWebConfigSuite)).toBe(true);
    expect(
      (DefaultRuntimeConfigProvider as {readonly displayName?: string})
        .displayName,
    ).toBe('RuntimeConfigProvider');
    expect(
      (AppWebConfigProvider as {readonly displayName?: string}).displayName,
    ).toBe('AppWebConfigProvider');
    expect(
      (
        AnalyticsConfigSuite.RuntimeConfigProvider as {
          readonly displayName?: string;
        }
      ).displayName,
    ).toBe('AnalyticsConfigProvider');
  });

  it('provides typed runtime configuration to descendants and supports nested provider overrides', () => {
    render(
      <DefaultRuntimeConfigProvider
        config={{profile: 'dev', apiBaseUrl: 'https://dev.example.com'}}
      >
        <ConfigConsumer testId="outer" />
        <DefaultRuntimeConfigProvider
          config={{profile: 'prod', apiBaseUrl: 'https://prod.example.com'}}
        >
          <ConfigConsumer testId="inner" />
        </DefaultRuntimeConfigProvider>
      </DefaultRuntimeConfigProvider>,
    );

    expect(screen.getByTestId('outer')).toHaveTextContent(
      'dev:https://dev.example.com',
    );
    expect(screen.getByTestId('inner')).toHaveTextContent(
      'prod:https://prod.example.com',
    );
  });

  it('isolates multiple typed runtime configuration contexts in the same React tree', () => {
    render(
      <AppWebConfigProvider
        config={{profile: 'prod', apiBaseUrl: 'https://api.example.com'}}
      >
        <AnalyticsConfigSuite.RuntimeConfigProvider
          config={{endpoint: 'https://telemetry.example.com'}}
        >
          <MultiConfigConsumer />
        </AnalyticsConfigSuite.RuntimeConfigProvider>
      </AppWebConfigProvider>,
    );

    expect(screen.getByTestId('multi')).toHaveTextContent(
      'https://api.example.com|https://telemetry.example.com',
    );
  });

  it('throws a descriptive error when useRuntimeConfig is called outside its RuntimeConfigProvider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {
      // Silence expected React unmounted-context error logging.
    });

    expect(() => render(<UnmountedDefaultConsumer />)).toThrow(
      'useRuntimeConfig must be used within a RuntimeConfigProvider.',
    );

    expect(() =>
      render(
        <DefaultRuntimeConfigProvider
          config={{profile: 'local', apiBaseUrl: '/api'}}
        >
          <UnmountedNamedConsumer />
        </DefaultRuntimeConfigProvider>,
      ),
    ).toThrow(
      'useRuntimeConfig must be used within a RuntimeConfigProvider (AppWebConfig).',
    );
  });
});
