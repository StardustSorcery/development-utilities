import type {
  AnyProcedure,
  AnyRouter,
  TRPCRouterRecord,
  inferProcedureInput,
  inferProcedureOutput,
  inferRouterContext,
} from '@trpc/server';

type UnwrapRouterRecord<TRouterOrRecord> = TRouterOrRecord extends AnyRouter
  ? TRouterOrRecord['_def']['record']
  : TRouterOrRecord extends TRPCRouterRecord
    ? TRouterOrRecord
    : never;

type DefaultRouterContext<TRouterOrRecord> = TRouterOrRecord extends AnyRouter
  ? inferRouterContext<TRouterOrRecord>
  : unknown;

/**
 * 単一の tRPC プロシージャ定義から実装ハンドラ関数の型を推論する。
 */
export type InferProcedureHandler<
  TProcedure extends AnyProcedure,
  TContext = unknown,
> = (opts: {
  input: inferProcedureInput<TProcedure>;
  ctx: TContext;
}) =>
  Promise<inferProcedureOutput<TProcedure>> | inferProcedureOutput<TProcedure>;

/**
 * スタブ契約ルーター（またはルーターレコード）から、プロシージャ階層に対応する実装ハンドラオブジェクト型を再帰的に推論する。
 *
 * 第 2 型引数 `TContext` を省略した場合は、ルーター定義のコンテキスト型（`inferRouterContext<TRouter>`）が自動推論される。
 */
export type InferRouterHandlers<
  TRouterOrRecord extends AnyRouter | TRPCRouterRecord,
  TContext = DefaultRouterContext<TRouterOrRecord>,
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
