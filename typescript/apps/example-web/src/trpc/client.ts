import {
  createTrpcClientContext,
  createWebTrpcClient,
  type WebTrpcBatchOptions,
  type WebTrpcClientUrlOptions,
} from '@stardustsorcery/vite-react-lib-trpc';
import type {HTTPHeaders, TRPCClient} from '@trpc/client';
import type {ExampleContractRouter} from './contract.js';

export type ExampleTrpcClient = TRPCClient<ExampleContractRouter>;

export const {TrpcClientProvider, useTrpcClient} =
  createTrpcClientContext<ExampleContractRouter>({
    displayName: 'ExampleApiTrpc',
  });

export interface CreateExampleTrpcClientOptions {
  /** Target tRPC endpoint URL (typically `config.VITE_API_BASE_URL`, e.g. `'/trpc'`). */
  readonly url: string | URL;
  /** Optional static `x-actor-id` header forwarded for protected mutations (`tasks.create`, etc.). */
  readonly defaultActorId?: string;
  /** Optional dynamic `x-actor-id` resolver taking precedence over `defaultActorId`. */
  readonly getActorId?: () => string | undefined;
  /** HTTP batching behavior (`true` by default via `httpBatchLink`). */
  readonly batch?: boolean | WebTrpcBatchOptions;
  /** Optional custom `fetch` implementation (used in DOM integration tests). */
  readonly fetch?: WebTrpcClientUrlOptions<ExampleContractRouter>['fetch'];
  /** Optional custom `x-request-id` correlation generator. */
  readonly generateRequestId?: () => string;
}

/**
 * Constructs a typed browser tRPC client (`httpBatchLink` + automatic per-batch `x-request-id` injection)
 * bound to {@link ExampleContractRouter}.
 */
export function createExampleTrpcClient(
  options: CreateExampleTrpcClientOptions,
): ExampleTrpcClient {
  return createWebTrpcClient<ExampleContractRouter>({
    url: options.url,
    ...(options.batch !== undefined ? {batch: options.batch} : {}),
    ...(options.fetch !== undefined ? {fetch: options.fetch} : {}),
    ...(options.generateRequestId !== undefined
      ? {generateRequestId: options.generateRequestId}
      : {}),
    headers: (): HTTPHeaders => {
      const rawActorId = options.getActorId
        ? options.getActorId()
        : options.defaultActorId;
      const trimmedActorId = rawActorId?.trim();
      return trimmedActorId !== undefined && trimmedActorId !== ''
        ? {'x-actor-id': trimmedActorId}
        : {};
    },
  });
}
