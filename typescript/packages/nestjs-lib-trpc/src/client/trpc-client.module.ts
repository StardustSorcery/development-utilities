import {Module, type DynamicModule, type Provider} from '@nestjs/common';
import type {TRPCClient} from '@trpc/client';
import type {AnyRouter} from '@trpc/server';
import {
  createNestTrpcClient,
  validateNestTrpcClientOptions,
  type NestTrpcClientOptions,
} from './create-nest-trpc-client.js';
import {
  resolveClientInjectionToken,
  type TrpcClientModuleAsyncOptions,
  type TrpcClientModuleOptions,
  type TrpcClientOptionsFactory,
} from './trpc-client-module.options.js';

function assertSingleAsyncOption<TRouter extends AnyRouter>(
  asyncOptions: TrpcClientModuleAsyncOptions<TRouter>,
): void {
  const configured = [
    asyncOptions.useFactory !== undefined,
    asyncOptions.useClass !== undefined,
    asyncOptions.useExisting !== undefined,
  ].filter(Boolean).length;

  if (configured !== 1) {
    throw new Error(
      'TrpcClientModule.registerAsync requires exactly one of "useFactory", "useClass", or "useExisting".',
    );
  }
}

function createAsyncOptionsProviders<TRouter extends AnyRouter>(
  optionsToken: symbol,
  asyncOptions: TrpcClientModuleAsyncOptions<TRouter>,
): Provider[] {
  if (asyncOptions.useFactory !== undefined) {
    return [
      {
        provide: optionsToken,
        useFactory: asyncOptions.useFactory as (...args: unknown[]) => unknown,
        inject: [...(asyncOptions.inject ?? [])],
      },
    ];
  }

  if (asyncOptions.useClass !== undefined) {
    return [
      asyncOptions.useClass,
      {
        provide: optionsToken,
        useFactory: (factory: TrpcClientOptionsFactory<TRouter>) =>
          factory.createTrpcClientOptions(),
        inject: [asyncOptions.useClass],
      },
    ];
  }

  if (asyncOptions.useExisting !== undefined) {
    return [
      {
        provide: optionsToken,
        useFactory: (factory: TrpcClientOptionsFactory<TRouter>) =>
          factory.createTrpcClientOptions(),
        inject: [asyncOptions.useExisting],
      },
    ];
  }

  throw new Error(
    'TrpcClientModule.registerAsync requires exactly one of "useFactory", "useClass", or "useExisting".',
  );
}

/**
 * Transport-agnostic NestJS dynamic module registering one or more typed `@trpc/client` v11
 * instances in the NestJS DI container under {@link TRPC_CLIENT_TOKEN} or custom named tokens
 * created via {@link createTrpcClientToken}.
 */
@Module({})
export class TrpcClientModule {
  /**
   * Registers a typed `TRPCClient<TRouter>` synchronously under `options.token` (defaults to `TRPC_CLIENT_TOKEN`).
   */
  static register<TRouter extends AnyRouter = AnyRouter>(
    options: TrpcClientModuleOptions<TRouter>,
  ): DynamicModule {
    const {token, isGlobal, extraProviders, ...rawClientOptions} = options;
    const resolvedToken = resolveClientInjectionToken(token);
    const clientOptions =
      rawClientOptions as unknown as NestTrpcClientOptions<TRouter>;
    validateNestTrpcClientOptions(clientOptions);

    return {
      module: TrpcClientModule,
      ...(isGlobal === true ? {global: true} : {}),
      providers: [
        ...(extraProviders ?? []),
        {
          provide: resolvedToken,
          useFactory: (): TRPCClient<TRouter> =>
            createNestTrpcClient(clientOptions),
        },
      ],
      exports: [resolvedToken],
    };
  }

  /**
   * Registers a typed `TRPCClient<TRouter>` asynchronously (`useFactory`, `useClass`, or `useExisting`).
   * Uses a fresh internal options symbol per invocation so multiple global/scoped `TrpcClientModule`
   * registrations in the same NestJS application never collide.
   */
  static registerAsync<TRouter extends AnyRouter = AnyRouter>(
    asyncOptions: TrpcClientModuleAsyncOptions<TRouter>,
  ): DynamicModule {
    assertSingleAsyncOption(asyncOptions);
    const resolvedToken = resolveClientInjectionToken(asyncOptions.token);
    const optionsToken = Symbol('TRPC_CLIENT_MODULE_OPTIONS');
    const asyncProviders = createAsyncOptionsProviders(
      optionsToken,
      asyncOptions,
    );

    return {
      module: TrpcClientModule,
      ...(asyncOptions.isGlobal === true ? {global: true} : {}),
      imports: [...(asyncOptions.imports ?? [])],
      providers: [
        ...asyncProviders,
        ...(asyncOptions.extraProviders ?? []),
        {
          provide: resolvedToken,
          inject: [optionsToken],
          useFactory: (
            resolvedOptions: NestTrpcClientOptions<TRouter>,
          ): TRPCClient<TRouter> => createNestTrpcClient(resolvedOptions),
        },
      ],
      exports: [resolvedToken],
    };
  }
}
