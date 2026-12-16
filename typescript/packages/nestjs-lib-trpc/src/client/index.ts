export {
  createNestTrpcClient,
  extractTrpcClientErrorData,
  validateNestTrpcClientOptions,
  type NestTrpcClientCustomLinksOptions,
  type NestTrpcClientOptions,
  type NestTrpcClientUrlOptions,
  type NestTrpcHttpTransportOptions,
  type TrpcBatchOptions,
  type TrpcClientHeaderContext,
  type TrpcClientHeadersResolver,
} from './create-nest-trpc-client.js';

export {
  InjectTrpcClient,
  TRPC_CLIENT_TOKEN,
  createTrpcClientToken,
  resolveClientInjectionToken,
  type TrpcClientModuleAsyncOptions,
  type TrpcClientModuleExtras,
  type TrpcClientModuleOptions,
  type TrpcClientOptionsFactory,
} from './trpc-client-module.options.js';

export {TrpcClientModule} from './trpc-client.module.js';
