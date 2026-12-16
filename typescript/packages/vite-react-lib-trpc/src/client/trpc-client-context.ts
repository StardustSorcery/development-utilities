import type {TRPCClient} from '@trpc/client';
import type {AnyRouter} from '@trpc/server';
import {
  createContext,
  createElement,
  useContext,
  type ReactElement,
  type ReactNode,
} from 'react';

/**
 * Configuration options for {@link createTrpcClientContext}.
 */
export interface CreateTrpcClientContextOptions {
  /**
   * Optional React DevTools display name prefix for the Context and Provider
   * (defaults to `'TrpcClient'`).
   */
  readonly displayName?: string;
}

/**
 * Props accepted by the `TrpcClientProvider` component returned from {@link createTrpcClientContext}.
 */
export interface TrpcClientProviderProps<
  TRouter extends AnyRouter = AnyRouter,
> {
  readonly client: TRPCClient<TRouter>;
  readonly children?: ReactNode;
}

/**
 * Frozen `{ TrpcClientProvider, useTrpcClient }` pair bound to a specific tRPC router type.
 */
export interface TrpcClientContextSuite<TRouter extends AnyRouter = AnyRouter> {
  readonly TrpcClientProvider: (
    props: TrpcClientProviderProps<TRouter>,
  ) => ReactElement;
  readonly useTrpcClient: () => TRPCClient<TRouter>;
}

/**
 * Creates an isolated, strongly typed React 18 & 19 Context provider and hook pair for a `TRPCClient<TRouter>`.
 * Call at module scope (outside component render bodies); invoke multiple times to isolate multi-service clients.
 */
export function createTrpcClientContext<TRouter extends AnyRouter = AnyRouter>(
  options?: CreateTrpcClientContextOptions,
): TrpcClientContextSuite<TRouter> {
  const trimmedName = options?.displayName?.trim();
  const baseName =
    trimmedName !== undefined && trimmedName.length > 0
      ? trimmedName
      : 'TrpcClient';

  const Context = createContext<TRPCClient<TRouter> | undefined>(undefined);
  Context.displayName = baseName.endsWith('Context')
    ? baseName
    : `${baseName}Context`;

  function TrpcClientProvider({
    client,
    children,
  }: TrpcClientProviderProps<TRouter>): ReactElement {
    return createElement(Context.Provider, {value: client}, children);
  }
  TrpcClientProvider.displayName = baseName.endsWith('Provider')
    ? baseName
    : `${baseName}Provider`;

  const unmountedMessage =
    baseName === 'TrpcClient'
      ? 'useTrpcClient must be used within a TrpcClientProvider.'
      : `useTrpcClient must be used within a TrpcClientProvider (${baseName}).`;

  function useTrpcClient(): TRPCClient<TRouter> {
    const client = useContext(Context);
    if (client === undefined) {
      throw new Error(unmountedMessage);
    }
    return client;
  }

  return Object.freeze({
    TrpcClientProvider,
    useTrpcClient,
  });
}
