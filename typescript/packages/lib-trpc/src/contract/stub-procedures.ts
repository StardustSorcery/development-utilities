import {
  TRPCError,
  type AnyProcedure,
  type ProcedureType,
  type TRPCMiddlewareBuilder,
  type TRPCMiddlewareFunction,
  type TRPCMutationProcedure,
  type TRPCProcedureBuilder,
  type TRPCQueryProcedure,
  type TRPCUnsetMarker,
} from '@trpc/server';
import type {StandardTrpcErrorShape} from '../errors/error-formatter.js';

type VoidType = ReturnType<() => void>;

type Simplify<T> = {[K in keyof T]: T[K]} & {};

type Overwrite<TBase, TOverrides> = 0 extends 1 & TOverrides
  ? Simplify<Omit<TBase, keyof TOverrides> & TOverrides>
  : [object] extends [TOverrides]
    ? TBase
    : Simplify<Omit<TBase, keyof TOverrides> & TOverrides>;

/**
 * Public branded marker representing an unset procedure input or output slot
 * on {@link ContractProcedureBuilder} before `.input(...)` or `.output(...)` is chained.
 *
 * Uses a string-keyed brand property rather than an unexported `unique symbol`
 * so reusable procedure builders exported across modules emit portable `.d.ts` files.
 */
export interface ContractUnsetMarker {
  readonly __contractUnsetBrand: '@stardustsorcery/lib-trpc/ContractUnsetMarker';
}

type AnyUnsetMarker = ContractUnsetMarker | TRPCUnsetMarker;

type ResolveWireInput<TInputIn> = [TInputIn] extends [AnyUnsetMarker]
  ? VoidType
  : TInputIn;

type ResolveParsedInput<TInputOut> = [TInputOut] extends [AnyUnsetMarker]
  ? undefined
  : TInputOut;

type ResolveOutput<TOutput, TFallback> = [TOutput] extends [AnyUnsetMarker]
  ? TFallback
  : TOutput;

type IntersectIfSet<TCurrent, TNext> = [TCurrent] extends [AnyUnsetMarker]
  ? TNext
  : [TNext] extends [AnyUnsetMarker]
    ? TCurrent
    : Simplify<TCurrent & TNext>;

/**
 * Standard Schema v1 inferred input/output type pair (`~standard.types`).
 */
export interface ContractStandardSchemaTypes<
  TInput = unknown,
  TOutput = TInput,
> {
  readonly input: TInput;
  readonly output: TOutput;
}

/**
 * Standard Schema v1 `~standard` descriptor accepted by {@link ContractProcedureBuilder}.
 */
export interface ContractStandardSchemaProps<
  TInput = unknown,
  TOutput = TInput,
> {
  readonly version: 1;
  readonly vendor: string;
  readonly validate: (value: unknown) => unknown;
  readonly types?: ContractStandardSchemaTypes<TInput, TOutput> | undefined;
}

/**
 * Minimal Standard Schema v1 contract (`zod`, `valibot`, `arktype`, etc.) used by
 * {@link ContractProcedureBuilder} `.input(...)` and `.output(...)` without relying on
 * internal `@trpc/server` parser types.
 */
export interface ContractStandardSchemaV1<TInput = unknown, TOutput = TInput> {
  readonly '~standard': ContractStandardSchemaProps<TInput, TOutput>;
}

type InferStandardSchemaInput<TSchema extends ContractStandardSchemaV1> = [
  NonNullable<TSchema['~standard']['types']>,
] extends [never]
  ? unknown
  : NonNullable<TSchema['~standard']['types']>['input'];

type InferStandardSchemaOutput<TSchema extends ContractStandardSchemaV1> = [
  NonNullable<TSchema['~standard']['types']>,
] extends [never]
  ? unknown
  : NonNullable<TSchema['~standard']['types']>['output'];

/**
 * Compile-time phantom metadata preserving parsed `TInputOut` (`z.output`), handler `TOutputIn`,
 * and middleware-merged `TContext` across `@trpc/server`'s built `Procedure` representation.
 */
export interface StubProcedurePhantom<
  TParsedInput = unknown,
  THandlerOutput = unknown,
  TResolvedContext = unknown,
  TType extends ProcedureType = ProcedureType,
> {
  readonly '~stubProcedurePhantom'?: {
    readonly parsedInput: TParsedInput;
    readonly handlerOutput: THandlerOutput;
    readonly resolvedContext: TResolvedContext;
    readonly procedureType: TType;
  };
}

/**
 * Portable public query procedure interface emitted into contract `.d.ts` declarations.
 *
 * Structurally satisfies `@trpc/server`'s `TRPCQueryProcedure` (for `@trpc/client`,
 * `inferRouterInputs`, and `inferRouterOutputs`) while carrying {@link StubProcedurePhantom}
 * metadata (for `InferRouterHandlers`, `InferRouterProcedureHandler`, and `implementRouter`).
 */
export interface ContractQueryProcedure<
  TWireInput = VoidType,
  TWireOutput = undefined,
  TParsedInput = [TWireInput] extends [VoidType] ? undefined : TWireInput,
  THandlerOutput = [TWireOutput] extends [undefined] ? VoidType : TWireOutput,
  TResolvedContext = object,
  TMeta = object,
  TErrorShape = StandardTrpcErrorShape,
>
  extends
    TRPCQueryProcedure<{
      input: TWireInput;
      output: TWireOutput;
      meta: TMeta;
      errorShape: TErrorShape;
    }>,
    StubProcedurePhantom<
      TParsedInput,
      THandlerOutput,
      TResolvedContext,
      'query'
    > {}

/**
 * Portable public mutation procedure interface emitted into contract `.d.ts` declarations.
 *
 * Structurally satisfies `@trpc/server`'s `TRPCMutationProcedure` (for `@trpc/client`,
 * `inferRouterInputs`, and `inferRouterOutputs`) while carrying {@link StubProcedurePhantom}
 * metadata (for `InferRouterHandlers`, `InferRouterProcedureHandler`, and `implementRouter`).
 */
export interface ContractMutationProcedure<
  TWireInput = VoidType,
  TWireOutput = undefined,
  TParsedInput = [TWireInput] extends [VoidType] ? undefined : TWireInput,
  THandlerOutput = [TWireOutput] extends [undefined] ? VoidType : TWireOutput,
  TResolvedContext = object,
  TMeta = object,
  TErrorShape = StandardTrpcErrorShape,
>
  extends
    TRPCMutationProcedure<{
      input: TWireInput;
      output: TWireOutput;
      meta: TMeta;
      errorShape: TErrorShape;
    }>,
    StubProcedurePhantom<
      TParsedInput,
      THandlerOutput,
      TResolvedContext,
      'mutation'
    > {}

/**
 * Concise explicit type-annotation alias for {@link ContractQueryProcedure}
 * (useful under `--isolatedDeclarations` or explicit DTO contract styles).
 */
export type ContractQuery<
  TInput = VoidType,
  TOutput = undefined,
  TParsedInput = [TInput] extends [VoidType] ? undefined : TInput,
  THandlerOutput = [TOutput] extends [undefined] ? VoidType : TOutput,
  TResolvedContext = object,
  TMeta = object,
  TErrorShape = StandardTrpcErrorShape,
> = ContractQueryProcedure<
  TInput,
  TOutput,
  TParsedInput,
  THandlerOutput,
  TResolvedContext,
  TMeta,
  TErrorShape
>;

/**
 * Concise explicit type-annotation alias for {@link ContractMutationProcedure}
 * (useful under `--isolatedDeclarations` or explicit DTO contract styles).
 */
export type ContractMutation<
  TInput = VoidType,
  TOutput = undefined,
  TParsedInput = [TInput] extends [VoidType] ? undefined : TInput,
  THandlerOutput = [TOutput] extends [undefined] ? VoidType : TOutput,
  TResolvedContext = object,
  TMeta = object,
  TErrorShape = StandardTrpcErrorShape,
> = ContractMutationProcedure<
  TInput,
  TOutput,
  TParsedInput,
  THandlerOutput,
  TResolvedContext,
  TMeta,
  TErrorShape
>;

/**
 * Portable public middleware builder interface returned by `createContractTrpc().middleware(...)`.
 */
export interface ContractMiddlewareBuilder<
  TContext,
  TMeta,
  TContextOverrides,
  TInputOut = unknown,
> extends TRPCMiddlewareBuilder<TContext, TMeta, TContextOverrides, TInputOut> {
  readonly '~contractMiddlewareBrand'?: '@stardustsorcery/lib-trpc/ContractMiddlewareBuilder';
}

/**
 * Portable public contract procedure builder providing Standard Schema v1 `.input(...)` /
 * `.output(...)` chaining, `.meta(...)`, `.use(...)`, `.concat(...)`, and zero-argument
 * `.query()` / `.mutation()` contract terminators.
 */
export interface ContractProcedureBuilder<
  TContext,
  TMeta,
  TContextOverrides,
  TInputIn,
  TInputOut,
  TOutputIn,
  TOutputOut,
  TErrorShape = StandardTrpcErrorShape,
> {
  readonly '~contractBuilderTypes'?: {
    readonly ctx: TContext;
    readonly meta: TMeta;
    readonly ctxOverrides: TContextOverrides;
    readonly inputIn: TInputIn;
    readonly inputOut: TInputOut;
    readonly outputIn: TOutputIn;
    readonly outputOut: TOutputOut;
    readonly errorShape: TErrorShape;
  };

  /** Adds a Standard Schema v1 input validator (e.g. Zod schema). */
  input<TSchema extends ContractStandardSchemaV1>(
    schema: TSchema,
  ): ContractProcedureBuilder<
    TContext,
    TMeta,
    TContextOverrides,
    IntersectIfSet<TInputIn, InferStandardSchemaInput<TSchema>>,
    IntersectIfSet<TInputOut, InferStandardSchemaOutput<TSchema>>,
    TOutputIn,
    TOutputOut,
    TErrorShape
  >;

  /** Adds a Standard Schema v1 output validator (e.g. Zod schema). */
  output<TSchema extends ContractStandardSchemaV1>(
    schema: TSchema,
  ): ContractProcedureBuilder<
    TContext,
    TMeta,
    TContextOverrides,
    TInputIn,
    TInputOut,
    IntersectIfSet<TOutputIn, InferStandardSchemaInput<TSchema>>,
    IntersectIfSet<TOutputOut, InferStandardSchemaOutput<TSchema>>,
    TErrorShape
  >;

  /** Sets procedure metadata shallow-merged with any previously configured metadata. */
  meta(
    meta: TMeta,
  ): ContractProcedureBuilder<
    TContext,
    TMeta,
    TContextOverrides,
    TInputIn,
    TInputOut,
    TOutputIn,
    TOutputOut,
    TErrorShape
  >;

  /** Appends a contract middleware (preserving narrowed context types for server handlers). */
  use<$ContextOverridesOut>(
    fn:
      | ContractMiddlewareBuilder<
          Overwrite<TContext, TContextOverrides>,
          TMeta,
          $ContextOverridesOut,
          TInputOut
        >
      | TRPCMiddlewareBuilder<
          Overwrite<TContext, TContextOverrides>,
          TMeta,
          $ContextOverridesOut,
          TInputOut
        >
      | TRPCMiddlewareFunction<
          TContext,
          TMeta,
          TContextOverrides,
          $ContextOverridesOut,
          TInputOut
        >,
  ): ContractProcedureBuilder<
    TContext,
    TMeta,
    Overwrite<TContextOverrides, $ContextOverridesOut>,
    TInputIn,
    TInputOut,
    TOutputIn,
    TOutputOut,
    TErrorShape
  >;

  /** Concatenates another compatible contract procedure builder onto this builder. */
  concat<
    $Context,
    $Meta,
    $ContextOverrides,
    $InputIn,
    $InputOut,
    $OutputIn,
    $OutputOut,
    $ErrorShape,
  >(
    builder: ContractProcedureBuilder<
      $Context,
      $Meta,
      $ContextOverrides,
      $InputIn,
      $InputOut,
      $OutputIn,
      $OutputOut,
      $ErrorShape
    >,
  ): ContractProcedureBuilder<
    TContext,
    TMeta,
    Overwrite<TContextOverrides, $ContextOverrides>,
    IntersectIfSet<TInputIn, $InputIn>,
    IntersectIfSet<TInputOut, $InputOut>,
    IntersectIfSet<TOutputIn, $OutputIn>,
    IntersectIfSet<TOutputOut, $OutputOut>,
    TErrorShape
  >;

  /**
   * Terminates this builder as a stub `query` procedure without requiring a dummy resolver
   * or manual return-type annotations.
   *
   * When `.output(...)` is omitted, client wire output resolves to `undefined` (`Promise<undefined>`)
   * while server handlers may return `void`.
   */
  query(): ContractQueryProcedure<
    ResolveWireInput<TInputIn>,
    ResolveOutput<TOutputOut, undefined>,
    ResolveParsedInput<TInputOut>,
    ResolveOutput<TOutputIn, VoidType>,
    Overwrite<TContext, TContextOverrides>,
    TMeta,
    TErrorShape
  >;

  /**
   * Terminates this builder as a stub `mutation` procedure without requiring a dummy resolver
   * or manual return-type annotations.
   *
   * When `.output(...)` is omitted, client wire output resolves to `undefined` (`Promise<undefined>`)
   * while server handlers may return `void`.
   */
  mutation(): ContractMutationProcedure<
    ResolveWireInput<TInputIn>,
    ResolveOutput<TOutputOut, undefined>,
    ResolveParsedInput<TInputOut>,
    ResolveOutput<TOutputIn, VoidType>,
    Overwrite<TContext, TContextOverrides>,
    TMeta,
    TErrorShape
  >;
}

function notImplemented(): never {
  throw new TRPCError({
    code: 'NOT_IMPLEMENTED',
    message: 'Procedure is not implemented in stub contract router.',
  });
}

interface RawProcedureBuilderLike {
  readonly _def: unknown;
  input(schema: unknown): RawProcedureBuilderLike;
  output(schema: unknown): RawProcedureBuilderLike;
  meta(meta: unknown): RawProcedureBuilderLike;
  errors(formatter: unknown): RawProcedureBuilderLike;
  use(middleware: unknown): RawProcedureBuilderLike;
  concat(builder: unknown): RawProcedureBuilderLike;
  unstable_concat(builder: unknown): RawProcedureBuilderLike;
  experimental_caller(caller: unknown): RawProcedureBuilderLike;
  query(resolver?: unknown): AnyProcedure;
  mutation(resolver?: unknown): AnyProcedure;
}

/**
 * Wraps an `initTRPC` runtime procedure builder so zero-argument `.query()` and `.mutation()`
 * terminators automatically attach the `NOT_IMPLEMENTED` stub resolver while remaining
 * 100% compatible with `stubQuery(...)`, `stubMutation(...)`, and `implementRouter(...)`.
 *
 * @internal
 */
export function wrapContractProcedureBuilder(rawBuilder: unknown): unknown {
  const target = rawBuilder as RawProcedureBuilderLike;
  return {
    _def: target._def,
    input: (schema: unknown) =>
      wrapContractProcedureBuilder(target.input(schema)),
    output: (schema: unknown) =>
      wrapContractProcedureBuilder(target.output(schema)),
    meta: (meta: unknown) => wrapContractProcedureBuilder(target.meta(meta)),
    errors: (formatter: unknown) =>
      wrapContractProcedureBuilder(target.errors(formatter)),
    use: (middleware: unknown) =>
      wrapContractProcedureBuilder(target.use(middleware)),
    concat: (other: unknown) =>
      wrapContractProcedureBuilder(target.concat(other)),
    unstable_concat: (other: unknown) =>
      wrapContractProcedureBuilder(target.unstable_concat(other)),
    experimental_caller: (caller: unknown) =>
      wrapContractProcedureBuilder(target.experimental_caller(caller)),
    query: (resolver?: unknown) =>
      target.query(typeof resolver === 'function' ? resolver : notImplemented),
    mutation: (resolver?: unknown) =>
      target.mutation(
        typeof resolver === 'function' ? resolver : notImplemented,
      ),
  };
}

function createStubProcedure(
  builder: unknown,
  kind: 'query' | 'mutation',
): AnyProcedure {
  const target = builder as Record<
    'query' | 'mutation',
    (resolver: () => never) => AnyProcedure
  >;
  return target[kind](notImplemented);
}

type ResolveExplicitHandlerFallback<TExplicitOutput> = [
  NoInfer<TExplicitOutput>,
] extends [undefined]
  ? VoidType
  : NoInfer<TExplicitOutput>;

/**
 * Terminates a contract or tRPC `ProcedureBuilder` chain as a stub `query` procedure while
 * preserving parsed `TInputOut` (`z.output`), handler `TOutputIn`, and middleware context overrides.
 */
export function stubQuery<
  TContext,
  TMeta,
  TContextOverrides,
  TInputIn,
  TInputOut,
  TOutputIn,
  TOutputOut,
  TErrorShape,
  TExplicitOutput = undefined,
>(
  builder:
    | ContractProcedureBuilder<
        TContext,
        TMeta,
        TContextOverrides,
        TInputIn,
        TInputOut,
        TOutputIn,
        TOutputOut,
        TErrorShape
      >
    | TRPCProcedureBuilder<
        TContext,
        TMeta,
        TContextOverrides,
        TInputIn,
        TInputOut,
        TOutputIn,
        TOutputOut,
        false,
        TErrorShape
      >,
): ContractQueryProcedure<
  ResolveWireInput<TInputIn>,
  ResolveOutput<TOutputOut, NoInfer<TExplicitOutput>>,
  ResolveParsedInput<TInputOut>,
  ResolveOutput<TOutputIn, ResolveExplicitHandlerFallback<TExplicitOutput>>,
  Overwrite<TContext, TContextOverrides>,
  TMeta,
  TErrorShape
> {
  return createStubProcedure(builder, 'query') as ContractQueryProcedure<
    ResolveWireInput<TInputIn>,
    ResolveOutput<TOutputOut, NoInfer<TExplicitOutput>>,
    ResolveParsedInput<TInputOut>,
    ResolveOutput<TOutputIn, ResolveExplicitHandlerFallback<TExplicitOutput>>,
    Overwrite<TContext, TContextOverrides>,
    TMeta,
    TErrorShape
  >;
}

/**
 * Terminates a contract or tRPC `ProcedureBuilder` chain as a stub `mutation` procedure while
 * preserving parsed `TInputOut` (`z.output`), handler `TOutputIn`, and middleware context overrides.
 */
export function stubMutation<
  TContext,
  TMeta,
  TContextOverrides,
  TInputIn,
  TInputOut,
  TOutputIn,
  TOutputOut,
  TErrorShape,
  TExplicitOutput = undefined,
>(
  builder:
    | ContractProcedureBuilder<
        TContext,
        TMeta,
        TContextOverrides,
        TInputIn,
        TInputOut,
        TOutputIn,
        TOutputOut,
        TErrorShape
      >
    | TRPCProcedureBuilder<
        TContext,
        TMeta,
        TContextOverrides,
        TInputIn,
        TInputOut,
        TOutputIn,
        TOutputOut,
        false,
        TErrorShape
      >,
): ContractMutationProcedure<
  ResolveWireInput<TInputIn>,
  ResolveOutput<TOutputOut, NoInfer<TExplicitOutput>>,
  ResolveParsedInput<TInputOut>,
  ResolveOutput<TOutputIn, ResolveExplicitHandlerFallback<TExplicitOutput>>,
  Overwrite<TContext, TContextOverrides>,
  TMeta,
  TErrorShape
> {
  return createStubProcedure(builder, 'mutation') as ContractMutationProcedure<
    ResolveWireInput<TInputIn>,
    ResolveOutput<TOutputOut, NoInfer<TExplicitOutput>>,
    ResolveParsedInput<TInputOut>,
    ResolveOutput<TOutputIn, ResolveExplicitHandlerFallback<TExplicitOutput>>,
    Overwrite<TContext, TContextOverrides>,
    TMeta,
    TErrorShape
  >;
}
