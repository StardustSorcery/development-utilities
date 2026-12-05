import type {
  AnyProcedure,
  AnyRouter,
  TRPCRouterRecord,
  inferProcedureInput,
  inferProcedureOutput,
} from '@trpc/server';

export type InferProcedureHandler<
  TProcedure extends AnyProcedure,
  TContext = unknown,
> = (opts: {
  input: inferProcedureInput<TProcedure>;
  ctx: TContext;
}) =>
  Promise<inferProcedureOutput<TProcedure>> | inferProcedureOutput<TProcedure>;

type UnwrapRouterRecord<TRouterOrRecord> = TRouterOrRecord extends AnyRouter
  ? TRouterOrRecord['_def']['record']
  : TRouterOrRecord extends TRPCRouterRecord
    ? TRouterOrRecord
    : never;

export type InferRouterHandlers<
  TRouterOrRecord extends AnyRouter | TRPCRouterRecord,
  TContext = unknown,
> = {
  [
    K in keyof UnwrapRouterRecord<TRouterOrRecord>
  ]: UnwrapRouterRecord<TRouterOrRecord>[K] extends AnyProcedure
    ? InferProcedureHandler<UnwrapRouterRecord<TRouterOrRecord>[K], TContext>
    : UnwrapRouterRecord<TRouterOrRecord>[K] extends
          AnyRouter | TRPCRouterRecord
      ? InferRouterHandlers<UnwrapRouterRecord<TRouterOrRecord>[K], TContext>
      : never;
};

export type RouterHandlersInput<
  TRouter extends AnyRouter,
  TContext = unknown,
> = InferRouterHandlers<TRouter, TContext>;
