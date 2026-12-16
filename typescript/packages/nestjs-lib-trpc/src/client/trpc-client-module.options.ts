import {
  Inject,
  type InjectionToken,
  type ModuleMetadata,
  type OptionalFactoryDependency,
  type Provider,
  type Type,
} from '@nestjs/common';
import type {AnyRouter} from '@trpc/server';
import type {NestTrpcClientOptions} from './create-nest-trpc-client.js';

/**
 * Default NestJS DI injection token for the primary `TRPCClient` registered via `TrpcClientModule`.
 */
export const TRPC_CLIENT_TOKEN = Symbol.for(
  '@stardustsorcery/nestjs-lib-trpc/TRPC_CLIENT_TOKEN',
);

/**
 * Creates a deterministic, cross-module NestJS DI symbol token for a named upstream tRPC client
 * (e.g. `export const BILLING_TRPC = createTrpcClientToken('billing')`), enabling a single NestJS
 * application to inject multiple typed upstream tRPC clients side-by-side without token collisions.
 */
export function createTrpcClientToken(name: string): symbol {
  if (typeof name !== 'string' || name.trim() === '') {
    throw new RangeError(
      'createTrpcClientToken requires a non-empty client name.',
    );
  }
  return Symbol.for(`@stardustsorcery/nestjs-lib-trpc/client:${name.trim()}`);
}

/**
 * Normalizes and validates an optional {@link InjectionToken}, defaulting to {@link TRPC_CLIENT_TOKEN}.
 */
export function resolveClientInjectionToken(
  token?: InjectionToken,
): InjectionToken {
  if (token === undefined) {
    return TRPC_CLIENT_TOKEN;
  }
  if (typeof token === 'string' && token.trim() === '') {
    throw new RangeError('tRPC client DI token must not be an empty string.');
  }
  return token;
}

/**
 * Parameter / property decorator injecting the `TRPCClient` registered under `token`
 * (defaults to {@link TRPC_CLIENT_TOKEN}).
 */
export function InjectTrpcClient(
  token?: InjectionToken,
): ParameterDecorator & PropertyDecorator {
  return Inject(resolveClientInjectionToken(token));
}

/**
 * NestJS DI registration metadata shared by `TrpcClientModule.register` and `TrpcClientModule.registerAsync`.
 */
export interface TrpcClientModuleExtras {
  /**
   * DI token under which the `TRPCClient<TRouter>` is provided and exported.
   *
   * @default TRPC_CLIENT_TOKEN
   */
  readonly token?: InjectionToken;
  /**
   * Whether to expose the `TRPCClient<TRouter>` token in the global NestJS DI scope.
   *
   * @default false
   */
  readonly isGlobal?: boolean;
  /**
   * Additional helper providers registered within this dynamic module scope.
   */
  readonly extraProviders?: Provider[];
}

/**
 * Synchronous registration options for `TrpcClientModule.register`.
 */
export type TrpcClientModuleOptions<TRouter extends AnyRouter = AnyRouter> =
  NestTrpcClientOptions<TRouter> & TrpcClientModuleExtras;

/**
 * Factory class contract for `useClass` / `useExisting` in `TrpcClientModule.registerAsync`.
 */
export interface TrpcClientOptionsFactory<
  TRouter extends AnyRouter = AnyRouter,
> {
  createTrpcClientOptions():
    NestTrpcClientOptions<TRouter> | Promise<NestTrpcClientOptions<TRouter>>;
}

/**
 * Asynchronous registration options for `TrpcClientModule.registerAsync`.
 * Exactly one of `useFactory`, `useClass`, or `useExisting` must be specified.
 */
export interface TrpcClientModuleAsyncOptions<
  TRouter extends AnyRouter = AnyRouter,
>
  extends Pick<ModuleMetadata, 'imports'>, TrpcClientModuleExtras {
  readonly useFactory?: (
    ...args: never[]
  ) => NestTrpcClientOptions<TRouter> | Promise<NestTrpcClientOptions<TRouter>>;
  readonly inject?: readonly (InjectionToken | OptionalFactoryDependency)[];
  readonly useClass?: Type<TrpcClientOptionsFactory<TRouter>>;
  readonly useExisting?: Type<TrpcClientOptionsFactory<TRouter>>;
}
