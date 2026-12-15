import {TRPCError} from '@trpc/server';

/**
 * スタブ契約ルーターのプロシージャ定義に渡すプレースホルダ resolver。
 *
 * 戻り値型が `never` のため、任意の `.output(...)` スキーマを持つ `query` / `mutation` / `subscription` にそのまま渡せる。
 * {@link implementRouter} で実ハンドラが注入される前に直接呼び出された場合は `NOT_IMPLEMENTED` の `TRPCError` を送出する。
 */
export function notImplemented(): never {
  throw new TRPCError({
    code: 'NOT_IMPLEMENTED',
    message: 'Procedure is not implemented in stub contract router.',
  });
}
