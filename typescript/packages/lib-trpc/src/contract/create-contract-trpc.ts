import {
  initTRPC,
  type TRPCBuilder,
  type TRPCCombinedDataTransformer,
  type TRPCDataTransformer,
  type TRPCErrorFormatter,
  type TRPCPathSeparator,
  type TRPCRootObject,
  type TRPCRuntimeConfigOptions,
} from '@trpc/server';
import {
  createTrpcErrorFormatter,
  type StandardTrpcErrorShape,
} from '../errors/error-formatter.js';

/**
 * Optional contract-level configuration forwarded to `initTRPC` by {@link createContractTrpc}.
 *
 * `allowOutsideOfServer: true`, `isDev: false`, and `errorFormatter: createTrpcErrorFormatter()`
 * are always applied automatically so shared contract modules load safely outside server
 * runtimes while baking {@link StandardTrpcErrorShape} into router `$types.errorShape`.
 */
export interface ContractTrpcOptions<TMeta extends object = object> {
  /** Default procedure metadata inherited before per-procedure `.meta(...)` overrides. */
  readonly defaultMeta?: TMeta;
  /** Custom procedure path separator (`'.'` by default) preserved by `implementRouter`. */
  readonly pathSeparator?: TRPCPathSeparator;
  /** Optional data transformer shared between tRPC clients and `implementRouter`. */
  readonly transformer?: TRPCCombinedDataTransformer | TRPCDataTransformer;
}

/**
 * Contract options without a custom data transformer (`$types.transformer = false`).
 */
export interface ContractTrpcOptionsWithoutTransformer<
  TMeta extends object = object,
> extends ContractTrpcOptions<TMeta> {
  readonly transformer?: undefined;
}

/**
 * Contract options with a custom data transformer (`$types.transformer = true`).
 */
export interface ContractTrpcOptionsWithTransformer<
  TMeta extends object = object,
> extends ContractTrpcOptions<TMeta> {
  readonly transformer: TRPCCombinedDataTransformer | TRPCDataTransformer;
}

/**
 * Portable tRPC v11 root builder type returned by {@link createContractTrpc}, preconfigured with
 * `allowOutsideOfServer: true` and {@link StandardTrpcErrorShape} wire error typing.
 */
export type ContractTrpcRoot<
  TContext extends object = object,
  TMeta extends object = object,
  THasTransformer extends boolean = false,
> = TRPCRootObject<
  TContext,
  TMeta,
  {
    readonly allowOutsideOfServer: true;
    readonly errorFormatter: TRPCErrorFormatter<
      TContext,
      StandardTrpcErrorShape
    >;
  },
  {
    ctx: TContext;
    meta: TMeta;
    errorShape: StandardTrpcErrorShape;
    transformer: THasTransformer;
  }
>;

/**
 * Creates a tRPC v11 root builder (`t`) tailored for shared stub contract packages with:
 * - `allowOutsideOfServer: true` so client/browser runtimes can evaluate shared contract modules,
 * - `isDev: false` so raw contract error shapes never serialize internal stack traces by default,
 * - `errorFormatter: createTrpcErrorFormatter()` so {@link StandardTrpcErrorShape} (`data: StandardTrpcErrorData`)
 *   is baked into router `$types.errorShape` for downstream `@trpc/client` consumers.
 */
export function createContractTrpc<
  TContext extends object = object,
  TMeta extends object = object,
>(
  options?: ContractTrpcOptionsWithoutTransformer<TMeta>,
): ContractTrpcRoot<TContext, TMeta>;
export function createContractTrpc<
  TContext extends object = object,
  TMeta extends object = object,
>(
  options: ContractTrpcOptionsWithTransformer<TMeta>,
): ContractTrpcRoot<TContext, TMeta, true>;
export function createContractTrpc<
  TContext extends object = object,
  TMeta extends object = object,
>(
  options?: ContractTrpcOptions<TMeta>,
): ContractTrpcRoot<TContext, TMeta> | ContractTrpcRoot<TContext, TMeta, true> {
  const builder = initTRPC as unknown as TRPCBuilder<TContext, TMeta>;
  const runtimeOptions = {
    ...(options?.defaultMeta !== undefined
      ? {
          defaultMeta: options.defaultMeta as TRPCRuntimeConfigOptions<
            TContext,
            TMeta
          >['defaultMeta'],
        }
      : {}),
    ...(options?.pathSeparator !== undefined
      ? {pathSeparator: options.pathSeparator}
      : {}),
    allowOutsideOfServer: true as const,
    isDev: false,
    errorFormatter: createTrpcErrorFormatter<TContext>(),
  };

  if (options?.transformer !== undefined) {
    return builder.create({
      ...runtimeOptions,
      transformer: options.transformer,
    });
  }

  return builder.create(runtimeOptions);
}
