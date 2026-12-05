import type {
  InjectionToken,
  ModuleMetadata,
  Provider,
  Type,
} from '@nestjs/common';
import type {AnyRouter} from '@trpc/server';
import type {
  CreateExpressContextOptions,
  createExpressMiddleware,
} from '@trpc/server/adapters/express';
import type {RouterHandlersInput} from '@stardustsorcery/trpc-core';

export const TRPC_MODULE_OPTIONS = Symbol('TRPC_MODULE_OPTIONS');

export interface TrpcContextFactory<TContext = unknown> {
  createContext(
    opts: CreateExpressContextOptions,
  ): TContext | Promise<TContext>;
}

export interface TrpcHandlersFactory<
  TRouter extends AnyRouter,
  TContext = unknown,
> {
  useFactory: (
    ...args: never[]
  ) =>
    | RouterHandlersInput<TRouter, TContext>
    | Promise<RouterHandlersInput<TRouter, TContext>>;
  inject?: InjectionToken[];
}

export type TrpcHandlersOption<TRouter extends AnyRouter, TContext = unknown> =
  | Type<RouterHandlersInput<TRouter, TContext>>
  | TrpcHandlersFactory<TRouter, TContext>
  | RouterHandlersInput<TRouter, TContext>;

export type TrpcErrorHandler = NonNullable<
  Parameters<typeof createExpressMiddleware>[0]['onError']
>;

export interface TrpcModuleOptions<
  TRouter extends AnyRouter = AnyRouter,
  TContext = unknown,
> {
  path?: string;
  router: TRouter;
  handlers: TrpcHandlersOption<TRouter, TContext>;
  createContext?: (
    opts: CreateExpressContextOptions,
  ) => TContext | Promise<TContext>;
  contextFactory?: Type<TrpcContextFactory<TContext>>;
  onError?: TrpcErrorHandler;
  imports?: ModuleMetadata['imports'];
  providers?: Provider[];
}

export interface TrpcModuleAsyncOptions<
  TRouter extends AnyRouter = AnyRouter,
  TContext = unknown,
> {
  imports?: ModuleMetadata['imports'];
  inject?: InjectionToken[];
  useFactory: (
    ...args: never[]
  ) =>
    | TrpcModuleOptions<TRouter, TContext>
    | Promise<TrpcModuleOptions<TRouter, TContext>>;
  extraProviders?: Provider[];
}
