import {
  createContext,
  createElement,
  useContext,
  type ReactElement,
  type ReactNode,
} from 'react';

/**
 * Configuration options for {@link createRuntimeConfigContext}.
 */
export interface CreateRuntimeConfigContextOptions {
  /**
   * Optional React DevTools display name prefix for the Context and Provider
   * (defaults to `'RuntimeConfig'`).
   */
  readonly displayName?: string;
}

/**
 * Props accepted by the `RuntimeConfigProvider` component returned from {@link createRuntimeConfigContext}.
 */
export interface RuntimeConfigProviderProps<TConfig> {
  readonly config: TConfig;
  readonly children?: ReactNode;
}

/**
 * Frozen `{ RuntimeConfigProvider, useRuntimeConfig }` pair bound to a specific runtime configuration type.
 */
export interface RuntimeConfigContextSuite<TConfig> {
  readonly RuntimeConfigProvider: (
    props: RuntimeConfigProviderProps<TConfig>,
  ) => ReactElement;
  readonly useRuntimeConfig: () => TConfig;
}

const UNMOUNTED_RUNTIME_CONFIG = Symbol(
  '@stardustsorcery/vite-react-lib-appcore/UNMOUNTED_RUNTIME_CONFIG',
);

/**
 * Creates an isolated, strongly typed React 18 & 19 Context provider and hook pair for validated runtime configuration.
 * Call at module scope (outside component render bodies).
 */
export function createRuntimeConfigContext<TConfig>(
  options?: CreateRuntimeConfigContextOptions,
): RuntimeConfigContextSuite<TConfig> {
  const trimmedName = options?.displayName?.trim();
  const baseName =
    trimmedName !== undefined && trimmedName.length > 0
      ? trimmedName
      : 'RuntimeConfig';

  const Context = createContext<TConfig | typeof UNMOUNTED_RUNTIME_CONFIG>(
    UNMOUNTED_RUNTIME_CONFIG,
  );
  Context.displayName = baseName.endsWith('Context')
    ? baseName
    : `${baseName}Context`;

  function RuntimeConfigProvider({
    config,
    children,
  }: RuntimeConfigProviderProps<TConfig>): ReactElement {
    return createElement(Context.Provider, {value: config}, children);
  }
  RuntimeConfigProvider.displayName = baseName.endsWith('Provider')
    ? baseName
    : `${baseName}Provider`;

  const unmountedMessage =
    baseName === 'RuntimeConfig'
      ? 'useRuntimeConfig must be used within a RuntimeConfigProvider.'
      : `useRuntimeConfig must be used within a RuntimeConfigProvider (${baseName}).`;

  function useRuntimeConfig(): TConfig {
    const config = useContext(Context);
    if (config === UNMOUNTED_RUNTIME_CONFIG) {
      throw new Error(unmountedMessage);
    }
    return config;
  }

  return Object.freeze({
    RuntimeConfigProvider,
    useRuntimeConfig,
  });
}
