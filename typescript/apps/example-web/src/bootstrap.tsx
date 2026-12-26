import type {Logger} from '@stardustsorcery/lib-common';
import type {
  LoadWebRuntimeConfigOptions,
  StartWebAppOptions,
} from '@stardustsorcery/vite-react-lib-appcore';
import type {ViteEnvLike} from '@stardustsorcery/vite-react-lib-common';
import {App} from './app.js';
import {AppErrorFallback} from './components/app-error-fallback.js';
import {
  RuntimeConfigProvider,
  webConfigSchema,
  type WebConfig,
} from './config/web-config.js';
import {
  TrpcClientProvider,
  createExampleTrpcClient,
  type CreateExampleTrpcClientOptions,
} from './trpc/client.js';

export interface ExampleWebBootstrapOverrides {
  readonly container?: Element | string;
  readonly env?: ViteEnvLike & Readonly<Record<string, unknown>>;
  readonly logger?: Logger;
  readonly configUrl?: string | false;
  readonly configRequired?: boolean;
  readonly configFetch?: LoadWebRuntimeConfigOptions<WebConfig>['fetch'];
  readonly configOverrides?: Readonly<Record<string, unknown>>;
  readonly trpcFetch?: CreateExampleTrpcClientOptions['fetch'];
  readonly generateRequestId?: () => string;
  readonly strictMode?: boolean;
  readonly captureGlobalErrors?: boolean;
}

/**
 * Builds the `startWebApp` composition-root configuration for `@stardustsorcery/example-web`
 * (`AppErrorFallback` + `webConfigSchema` `/config.json` loader + `createExampleTrpcClient` +
 * `<RuntimeConfigProvider><TrpcClientProvider><App /></TrpcClientProvider></RuntimeConfigProvider>`).
 */
export function createExampleWebStartOptions(
  overrides: ExampleWebBootstrapOverrides = {},
): StartWebAppOptions<Readonly<WebConfig>> & {
  readonly runtimeConfig: LoadWebRuntimeConfigOptions<WebConfig>;
} {
  const env = overrides.env ?? import.meta.env;

  return {
    serviceName: 'example-web',
    env,
    ...(overrides.container !== undefined
      ? {container: overrides.container}
      : {}),
    ...(overrides.logger !== undefined ? {logger: overrides.logger} : {}),
    ...(overrides.strictMode !== undefined
      ? {strictMode: overrides.strictMode}
      : {}),
    ...(overrides.captureGlobalErrors !== undefined
      ? {captureGlobalErrors: overrides.captureGlobalErrors}
      : {}),
    fallback: props => <AppErrorFallback {...props} />,
    runtimeConfig: {
      schema: webConfigSchema,
      env,
      url: overrides.configUrl ?? '/config.json',
      ...(overrides.configRequired !== undefined
        ? {required: overrides.configRequired}
        : {}),
      ...(overrides.configFetch !== undefined
        ? {fetch: overrides.configFetch}
        : {}),
      ...(overrides.configOverrides !== undefined
        ? {overrides: overrides.configOverrides}
        : {}),
    },
    app: ({config}) => {
      const trpcClient = createExampleTrpcClient({
        url: config.VITE_API_BASE_URL,
        ...(config.VITE_DEFAULT_ACTOR_ID !== undefined
          ? {defaultActorId: config.VITE_DEFAULT_ACTOR_ID}
          : {}),
        ...(overrides.trpcFetch !== undefined
          ? {fetch: overrides.trpcFetch}
          : {}),
        ...(overrides.generateRequestId !== undefined
          ? {generateRequestId: overrides.generateRequestId}
          : {}),
      });

      return (
        <RuntimeConfigProvider config={config}>
          <TrpcClientProvider client={trpcClient}>
            <App />
          </TrpcClientProvider>
        </RuntimeConfigProvider>
      );
    },
  };
}
