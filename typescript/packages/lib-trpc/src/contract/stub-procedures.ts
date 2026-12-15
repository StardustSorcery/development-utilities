import {
  TRPCError,
  type AnyProcedure,
  type ProcedureType,
  type TRPCMutationProcedure,
  type TRPCProcedureBuilder,
  type TRPCQueryProcedure,
  type TRPCUnsetMarker,
} from '@trpc/server';

declare const _STUB_PROCEDURE_PHANTOM: unique symbol;

type VoidType = ReturnType<() => void>;

type Simplify<T> = {[K in keyof T]: T[K]} & {};

type Overwrite<TBase, TOverrides> = Simplify<
  Omit<TBase, keyof TOverrides> & TOverrides
>;

type ResolveWireInput<TInputIn> = [TInputIn] extends [TRPCUnsetMarker]
  ? VoidType
  : TInputIn;

type ResolveParsedInput<TInputOut> = [TInputOut] extends [TRPCUnsetMarker]
  ? undefined
  : TInputOut;

type ResolveOutput<TOutput, TFallback> = [TOutput] extends [TRPCUnsetMarker]
  ? TFallback
  : TOutput;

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
  readonly [_STUB_PROCEDURE_PHANTOM]?: {
    readonly parsedInput: TParsedInput;
    readonly handlerOutput: THandlerOutput;
    readonly resolvedContext: TResolvedContext;
    readonly procedureType: TType;
  };
}

function notImplemented(): never {
  throw new TRPCError({
    code: 'NOT_IMPLEMENTED',
    message: 'Procedure is not implemented in stub contract router.',
  });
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

/**
 * Terminates a tRPC `ProcedureBuilder` chain as a stub `query` procedure while preserving
 * parsed `TInputOut` (`z.output`), handler `TOutputIn`, and middleware context overrides.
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
  TExplicitOutput = never,
>(
  builder: TRPCProcedureBuilder<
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
): TRPCQueryProcedure<{
  input: ResolveWireInput<TInputIn>;
  output: ResolveOutput<TOutputOut, TExplicitOutput>;
  meta: TMeta;
  errorShape: TErrorShape;
}> &
  StubProcedurePhantom<
    ResolveParsedInput<TInputOut>,
    ResolveOutput<TOutputIn, TExplicitOutput>,
    Overwrite<TContext, TContextOverrides>,
    'query'
  > {
  return createStubProcedure(builder, 'query') as TRPCQueryProcedure<{
    input: ResolveWireInput<TInputIn>;
    output: ResolveOutput<TOutputOut, TExplicitOutput>;
    meta: TMeta;
    errorShape: TErrorShape;
  }> &
    StubProcedurePhantom<
      ResolveParsedInput<TInputOut>,
      ResolveOutput<TOutputIn, TExplicitOutput>,
      Overwrite<TContext, TContextOverrides>,
      'query'
    >;
}

/**
 * Terminates a tRPC `ProcedureBuilder` chain as a stub `mutation` procedure while preserving
 * parsed `TInputOut` (`z.output`), handler `TOutputIn`, and middleware context overrides.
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
  TExplicitOutput = never,
>(
  builder: TRPCProcedureBuilder<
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
): TRPCMutationProcedure<{
  input: ResolveWireInput<TInputIn>;
  output: ResolveOutput<TOutputOut, TExplicitOutput>;
  meta: TMeta;
  errorShape: TErrorShape;
}> &
  StubProcedurePhantom<
    ResolveParsedInput<TInputOut>,
    ResolveOutput<TOutputIn, TExplicitOutput>,
    Overwrite<TContext, TContextOverrides>,
    'mutation'
  > {
  return createStubProcedure(builder, 'mutation') as TRPCMutationProcedure<{
    input: ResolveWireInput<TInputIn>;
    output: ResolveOutput<TOutputOut, TExplicitOutput>;
    meta: TMeta;
    errorShape: TErrorShape;
  }> &
    StubProcedurePhantom<
      ResolveParsedInput<TInputOut>,
      ResolveOutput<TOutputIn, TExplicitOutput>,
      Overwrite<TContext, TContextOverrides>,
      'mutation'
    >;
}
