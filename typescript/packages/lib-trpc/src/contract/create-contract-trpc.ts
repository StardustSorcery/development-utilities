import {
  initTRPC,
  type AnyProcedure,
  type AnyRouter,
  type AnyTRPCRootTypes,
  type TRPCBuilder,
  type TRPCCombinedDataTransformer,
  type TRPCDataTransformer,
  type TRPCMiddlewareFunction,
  type TRPCPathSeparator,
  type TRPCRootConfig,
  type TRPCRouterCaller,
  type TRPCRouterCallerFactory,
  type TRPCRouterDef,
  type TRPCRouterRecord,
  type TRPCRuntimeConfigOptions,
} from '@trpc/server';
import {
  createTrpcErrorFormatter,
  type StandardTrpcErrorShape,
} from '../errors/error-formatter.js';
import {
  wrapContractProcedureBuilder,
  type ContractMiddlewareBuilder,
  type ContractProcedureBuilder,
  type ContractUnsetMarker,
} from './stub-procedures.js';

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
 * Portable public tRPC root `$types` descriptor carried by {@link ContractRouter}
 * and {@link ContractTrpcRoot}.
 */
export interface ContractRootTypes<
  TContext extends object = object,
  TMeta extends object = object,
  TErrorShape = StandardTrpcErrorShape,
  TTransformer extends boolean = false,
> {
  ctx: TContext;
  meta: TMeta;
  errorShape: TErrorShape;
  transformer: TTransformer;
}

/**
 * Portable public contract router interface returned by `createContractTrpc().router(...)`
 * and `createContractTrpc().mergeRouters(...)`.
 *
 * Structurally satisfies `@trpc/server`'s `AnyRouter` (`Router<TRoot, TRecord>`) and
 * `@trpc/client`'s `TRPCClient<TRouter>` while keeping emitted downstream contract `.d.ts`
 * declarations completely free of `@trpc/server` internal chunk references.
 */
export interface ContractRouter<
  TRecord extends TRPCRouterRecord = TRPCRouterRecord,
  TRoot extends AnyTRPCRootTypes = ContractRootTypes,
> {
  _def: TRPCRouterDef<TRoot, TRecord>;
  createCaller: TRPCRouterCaller<TRoot, TRecord>;
}

/**
 * Input record accepted by {@link ContractRouterBuilder} (`t.router(...)`), supporting
 * procedures, nested `ContractRouter` / `AnyRouter` sub-routers, and nested plain records.
 */
export interface ContractRouterCreateOptions {
  readonly [key: string]:
    AnyProcedure | AnyRouter | ContractRouterCreateOptions;
}

type FlattenContractRouterEntry<TEntry> = TEntry extends AnyProcedure
  ? TEntry
  : TEntry extends ContractRouter<infer TSubRecord, AnyTRPCRootTypes>
    ? TSubRecord
    : TEntry extends AnyRouter
      ? TEntry['_def']['record']
      : TEntry extends ContractRouterCreateOptions
        ? FlattenContractRouterRecord<TEntry>
        : never;

type FlattenContractRouterRecord<TInput extends ContractRouterCreateOptions> =
  Extract<
    {
      -readonly [K in keyof TInput]: FlattenContractRouterEntry<TInput[K]>;
    } & {},
    TRPCRouterRecord
  >;

type MergeContractRouterRecordsRaw<TRouters extends readonly AnyRouter[]> =
  TRouters extends readonly [
    infer THead extends AnyRouter,
    ...infer TTail extends readonly AnyRouter[],
  ]
    ? THead['_def']['record'] & MergeContractRouterRecordsRaw<TTail>
    : unknown;

type MergeContractRouterRecords<TRouters extends readonly AnyRouter[]> =
  Extract<
    {
      [
        K in keyof MergeContractRouterRecordsRaw<TRouters>
      ]: MergeContractRouterRecordsRaw<TRouters>[K];
    } & {},
    TRPCRouterRecord
  >;

/**
 * Portable router factory signature on {@link ContractTrpcRoot} (`t.router(...)`) that
 * eagerly flattens nested sub-routers into {@link ContractRouter} so downstream `.d.ts`
 * emission references only `@stardustsorcery/lib-trpc`.
 */
export type ContractRouterBuilder<
  TRoot extends AnyTRPCRootTypes = ContractRootTypes,
> = <TInput extends ContractRouterCreateOptions>(
  input: TInput,
) => ContractRouter<FlattenContractRouterRecord<TInput>, TRoot>;

/**
 * Portable tRPC v11 root builder interface returned by {@link createContractTrpc}, preconfigured
 * with `allowOutsideOfServer: true`, {@link StandardTrpcErrorShape} wire error typing, and
 * zero-annotation {@link ContractProcedureBuilder} / {@link ContractRouter} builders.
 */
export interface ContractTrpcRoot<
  TContext extends object = object,
  TMeta extends object = object,
  THasTransformer extends boolean = false,
> {
  readonly _config: TRPCRootConfig<
    ContractRootTypes<TContext, TMeta, StandardTrpcErrorShape, THasTransformer>
  >;
  readonly procedure: ContractProcedureBuilder<
    TContext,
    TMeta,
    object,
    ContractUnsetMarker,
    ContractUnsetMarker,
    ContractUnsetMarker,
    ContractUnsetMarker
  >;
  readonly middleware: <$ContextOverrides>(
    fn: TRPCMiddlewareFunction<
      TContext,
      TMeta,
      object,
      $ContextOverrides,
      unknown
    >,
  ) => ContractMiddlewareBuilder<TContext, TMeta, $ContextOverrides>;
  readonly router: ContractRouterBuilder<
    ContractRootTypes<TContext, TMeta, StandardTrpcErrorShape, THasTransformer>
  >;
  readonly mergeRouters: <TRouters extends readonly AnyRouter[]>(
    ...routerList: [...TRouters]
  ) => ContractRouter<
    MergeContractRouterRecords<TRouters>,
    ContractRootTypes<TContext, TMeta, StandardTrpcErrorShape, THasTransformer>
  >;
  readonly createCallerFactory: TRPCRouterCallerFactory<
    ContractRootTypes<TContext, TMeta, StandardTrpcErrorShape, THasTransformer>
  >;
}

/**
 * Creates a tRPC v11 root builder (`t`) tailored for shared stub contract packages with:
 * - `allowOutsideOfServer: true` so client/browser runtimes can evaluate shared contract modules,
 * - `isDev: false` so raw contract error shapes never serialize internal stack traces by default,
 * - `errorFormatter: createTrpcErrorFormatter()` so {@link StandardTrpcErrorShape} (`data: StandardTrpcErrorData`)
 *   is baked into router `$types.errorShape` for downstream `@trpc/client` consumers,
 * - zero-argument `t.procedure....query()` / `.mutation()` terminators and `t.router(...)` returning
 *   portable public `@stardustsorcery/lib-trpc` contract interfaces (`ContractRouter`, `ContractQueryProcedure`,
 *   `ContractMutationProcedure`) requiring zero manual type annotations in `.d.ts`-emitting packages.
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

  const rawRoot =
    options?.transformer !== undefined
      ? builder.create({
          ...runtimeOptions,
          transformer: options.transformer,
        })
      : builder.create(runtimeOptions);

  return {
    ...rawRoot,
    procedure: wrapContractProcedureBuilder(rawRoot.procedure),
  } as unknown as
    ContractTrpcRoot<TContext, TMeta> | ContractTrpcRoot<TContext, TMeta, true>;
}
