import type {
  AnyProcedure,
  AnyRouter,
  ProcedureType,
  TRPCRouterRecord,
  inferProcedureOutput,
  inferRouterContext,
} from '@trpc/server';
import type {StubProcedurePhantom} from './stub-procedures.js';

declare const _DEFAULT_CONTEXT_SENTINEL: unique symbol;
export type DefaultContextSentinel = typeof _DEFAULT_CONTEXT_SENTINEL;

type VoidType = ReturnType<() => void>;
type TrpcAbortSignal = Parameters<AnyProcedure>[0]['signal'];
type MaybePromise<T> = Promise<T> | T;

type UnwrapRouterRecord<TRouterOrRecord> = TRouterOrRecord extends AnyRouter
  ? TRouterOrRecord['_def']['record']
  : TRouterOrRecord extends TRPCRouterRecord
    ? TRouterOrRecord
    : never;

type DefaultRouterContext<TRouterOrRecord> = TRouterOrRecord extends AnyRouter
  ? inferRouterContext<TRouterOrRecord>
  : unknown;

type InferParsedInput<TProcedure extends AnyProcedure> =
  TProcedure extends StubProcedurePhantom<infer TParsedInput>
    ? TParsedInput
    : [TProcedure['_def']['$types']['input']] extends [VoidType]
      ? undefined
      : TProcedure['_def']['$types']['input'];

type InferHandlerOutput<TProcedure extends AnyProcedure> =
  TProcedure extends StubProcedurePhantom<unknown, infer THandlerOutput>
    ? THandlerOutput
    : inferProcedureOutput<TProcedure>;

type ResolveHandlerContext<
  TProcedure extends AnyProcedure,
  TContext,
  TFallbackContext,
> = [TContext] extends [DefaultContextSentinel]
  ? TProcedure extends StubProcedurePhantom<
      unknown,
      unknown,
      infer TResolvedContext
    >
    ? TResolvedContext
    : TFallbackContext
  : TContext;

interface ProcedureHandlerOptions<
  TInput,
  TContext,
  TType extends ProcedureType = ProcedureType,
> {
  readonly input: TInput;
  readonly ctx: TContext;
  readonly signal?: TrpcAbortSignal;
  readonly path: string;
  readonly type: TType;
  readonly batchIndex?: number | undefined;
}

type InferRouterRecordHandlers<TRecord, TContext, TRootContext> = {
  [K in keyof TRecord]: TRecord[K] extends AnyProcedure
    ? (
        opts: ProcedureHandlerOptions<
          InferParsedInput<TRecord[K]>,
          ResolveHandlerContext<TRecord[K], TContext, TRootContext>,
          TRecord[K]['_def']['type']
        >,
      ) => MaybePromise<InferHandlerOutput<TRecord[K]>>
    : TRecord[K] extends AnyRouter | TRPCRouterRecord
      ? InferRouterRecordHandlers<
          UnwrapRouterRecord<TRecord[K]>,
          TContext,
          TRootContext
        >
      : never;
};

/**
 * Recursively infers the server handler tree required by `implementRouter` for a stub contract router.
 */
export type InferRouterHandlers<
  TRouterOrRecord extends AnyRouter | TRPCRouterRecord,
  TContext = DefaultContextSentinel,
> = InferRouterRecordHandlers<
  UnwrapRouterRecord<TRouterOrRecord>,
  TContext,
  DefaultRouterContext<TRouterOrRecord>
>;

type RecordProcedurePaths<TRecord> = {
  [K in keyof TRecord & string]: TRecord[K] extends AnyProcedure
    ? K
    : TRecord[K] extends AnyRouter | TRPCRouterRecord
      ? `${K}.${RecordProcedurePaths<UnwrapRouterRecord<TRecord[K]>>}`
      : never;
}[keyof TRecord & string];

type LookupProcedureAtPath<
  TRecord,
  TPath extends string,
> = TPath extends `${infer THead}.${infer TTail}`
  ? THead extends keyof TRecord
    ? TRecord[THead] extends AnyRouter | TRPCRouterRecord
      ? LookupProcedureAtPath<UnwrapRouterRecord<TRecord[THead]>, TTail>
      : never
    : never
  : TPath extends keyof TRecord
    ? TRecord[TPath] extends AnyProcedure
      ? TRecord[TPath]
      : never
    : never;

/**
 * Infers the handler function type for a procedure inside `TRouterOrRecord` addressed by its
 * dot-separated path (e.g. `InferRouterProcedureHandler<AppRouter, 'tasks.create'>`).
 */
export type InferRouterProcedureHandler<
  TRouterOrRecord extends AnyRouter | TRPCRouterRecord,
  TPath extends RecordProcedurePaths<UnwrapRouterRecord<TRouterOrRecord>>,
  TContext = DefaultContextSentinel,
> =
  LookupProcedureAtPath<
    UnwrapRouterRecord<TRouterOrRecord>,
    TPath
  > extends infer TProc extends AnyProcedure
    ? (
        opts: ProcedureHandlerOptions<
          InferParsedInput<TProc>,
          ResolveHandlerContext<
            TProc,
            TContext,
            DefaultRouterContext<TRouterOrRecord>
          >,
          TProc['_def']['type']
        >,
      ) => MaybePromise<InferHandlerOutput<TProc>>
    : never;

/**
 * Binds a method on `instance` to `instance` while preserving its exact TypeScript signature.
 */
export function bindHandlerMethod<
  TInstance extends object,
  TKey extends {
    [K in keyof TInstance]: TInstance[K] extends (...args: never[]) => unknown
      ? K
      : never;
  }[keyof TInstance],
>(instance: TInstance, methodName: TKey): TInstance[TKey] {
  const candidate = (instance as Record<PropertyKey, unknown>)[methodName];
  if (typeof candidate !== 'function') {
    throw new TypeError(
      `Property "${String(methodName)}" is not a function on handler instance.`,
    );
  }
  return (candidate as (...args: unknown[]) => unknown).bind(
    instance,
  ) as TInstance[TKey];
}
