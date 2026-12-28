import type {
  ConfigurableModuleAsyncOptions,
  FactoryProvider,
  InjectionToken,
  ModuleMetadata,
  Provider,
  Type,
} from '@nestjs/common';

/**
 * Minimal shape inspected by {@link assertSingleAsyncOption} to enforce `useFactory` xor `useClass` xor `useExisting`.
 */
export interface AsyncStrategyOptions {
  readonly useFactory?: unknown;
  readonly useClass?: unknown;
  readonly useExisting?: unknown;
}

/**
 * Options factory interface mapping `TFactoryMethodKey` to an options factory method.
 */
export type AsyncOptionsFactory<
  TOptions,
  TFactoryMethodKey extends string = 'createOptions',
> = Record<TFactoryMethodKey, () => Promise<TOptions> | TOptions>;

/**
 * Structural async options accepted by {@link createAsyncOptionsProviders} (compatible with
 * NestJS {@link ConfigurableModuleAsyncOptions} without template-literal key indexing issues).
 */
export interface AsyncProvidersOptions<
  TOptions,
  TFactoryMethodKey extends string = 'createOptions',
> extends Pick<ModuleMetadata, 'imports'> {
  readonly useExisting?: Type<AsyncOptionsFactory<TOptions, TFactoryMethodKey>>;
  readonly useClass?: Type<AsyncOptionsFactory<TOptions, TFactoryMethodKey>>;
  readonly useFactory?: FactoryProvider<TOptions>['useFactory'];
  readonly inject?: FactoryProvider['inject'];
}

/**
 * Type-safe NestJS dynamic module async registration options combining standard
 * {@link ConfigurableModuleAsyncOptions} (`useFactory` / `useClass` / `useExisting` / `inject` / `imports`)
 * with module-specific `TExtras`, avoiding untyped factory argument tuples and unsafe `useFactory` casts.
 */
export type ModuleAsyncOptions<
  TOptions,
  TFactoryMethodKey extends string = 'createOptions',
  TExtras = unknown,
> = ConfigurableModuleAsyncOptions<TOptions, TFactoryMethodKey> & TExtras;

/**
 * Parameters for {@link createAsyncOptionsProviders}.
 */
export interface CreateAsyncOptionsProvidersParams<
  TOptions,
  TFactoryMethodKey extends string = 'createOptions',
> {
  /** Human-readable caller label used in error messages (e.g. `'MongodbModule.forRootAsync'`). */
  readonly caller: string;
  /** Target DI token (often a per-invocation `Symbol(...)`) receiving the resolved `TOptions`. */
  readonly optionsToken: InjectionToken;
  /** Async module registration options (`useFactory`, `useClass`, or `useExisting`). */
  readonly asyncOptions: AsyncProvidersOptions<TOptions, TFactoryMethodKey>;
  /** Method name invoked on `useClass` / `useExisting` factory instances. */
  readonly factoryMethodName: TFactoryMethodKey;
}

/**
 * Asserts that `asyncOptions` specifies exactly one of `useFactory`, `useClass`, or `useExisting`.
 */
export function assertSingleAsyncOption(
  caller: string,
  asyncOptions: AsyncStrategyOptions,
): void {
  const configuredCount = [
    asyncOptions.useFactory !== undefined,
    asyncOptions.useClass !== undefined,
    asyncOptions.useExisting !== undefined,
  ].filter(Boolean).length;

  if (configuredCount !== 1) {
    throw new Error(
      `${caller} requires exactly one of "useFactory", "useClass", or "useExisting".`,
    );
  }
}

/**
 * Validates `asyncOptions` via {@link assertSingleAsyncOption} and builds NestJS `Provider[]`
 * resolving `optionsToken` asynchronously via `useFactory`, `useClass`, or `useExisting`
 * without untyped factory parameter lists or type assertions.
 */
export function createAsyncOptionsProviders<
  TOptions,
  TFactoryMethodKey extends string = 'createOptions',
>(
  params: CreateAsyncOptionsProvidersParams<TOptions, TFactoryMethodKey>,
): Provider[] {
  const {caller, optionsToken, asyncOptions, factoryMethodName} = params;
  assertSingleAsyncOption(caller, asyncOptions);

  if (asyncOptions.useFactory !== undefined) {
    const factoryProvider: FactoryProvider<TOptions> = {
      provide: optionsToken,
      useFactory: asyncOptions.useFactory,
      ...(asyncOptions.inject !== undefined
        ? {inject: [...asyncOptions.inject]}
        : {}),
    };
    return [factoryProvider];
  }

  if (asyncOptions.useClass !== undefined) {
    const useClass = asyncOptions.useClass;
    const factoryProvider: FactoryProvider<TOptions> = {
      provide: optionsToken,
      useFactory: (
        factory: AsyncOptionsFactory<TOptions, TFactoryMethodKey>,
      ): TOptions | Promise<TOptions> => factory[factoryMethodName](),
      inject: [useClass],
    };
    return [useClass, factoryProvider];
  }

  if (asyncOptions.useExisting !== undefined) {
    const useExisting = asyncOptions.useExisting;
    const factoryProvider: FactoryProvider<TOptions> = {
      provide: optionsToken,
      useFactory: (
        factory: AsyncOptionsFactory<TOptions, TFactoryMethodKey>,
      ): TOptions | Promise<TOptions> => factory[factoryMethodName](),
      inject: [useExisting],
    };
    return [factoryProvider];
  }

  throw new Error(
    `${caller} requires exactly one of "useFactory", "useClass", or "useExisting".`,
  );
}
