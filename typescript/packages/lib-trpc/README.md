# `@stardustsorcery/lib-trpc`

フレームワーク非依存の tRPC v11 スタブ契約ルーターおよびハンドラ注入ユーティリティパッケージです。契約（入出力スキーマ・ミドルウェア・ルーター構造）とサーバー実装を分離し、フロントエンド／クライアントとバックエンド間でサーバー実装詳細を持ち込まずにルーター型を共有できます。

## インストール

```bash
pnpm add @stardustsorcery/lib-trpc
```

Peer dependencies: `@trpc/server`（`^11`）

## 提供機能

### スタブ契約ルーターの定義と実装注入（`notImplemented`, `InferRouterHandlers`, `implementRouter`）

1. **契約定義**: `notImplemented` をプレースホルダ resolver として渡し、入出力スキーマとプロシージャ階層のみを持つスタブルーターを定義します。
2. **ハンドラ型推論**: `InferRouterHandlers<typeof appContractRouter>` で実装側が満たすべきハンドラ型（ネストされたサブルーターを含む）を自動推論します。
3. **ハンドラ注入**: `implementRouter(appContractRouter, handlers)` で、`input` / `output` バリデーションや middleware 設定を維持したまま実ハンドラをバインドした実行可能ルーターを生成します。

```ts
import {
  implementRouter,
  notImplemented,
  type InferRouterHandlers,
} from '@stardustsorcery/lib-trpc';
import {initTRPC} from '@trpc/server';
import {z} from 'zod';

interface RequestContext {
  readonly requestId: string;
}

const t = initTRPC.context<RequestContext>().create();

// 1. 契約ルーター定義（クライアント側とも型共有可能）
export const appContractRouter = t.router({
  items: t.router({
    getById: t.procedure
      .input(z.object({id: z.uuid()}))
      .output(z.object({id: z.uuid(), name: z.string()}))
      .query(notImplemented),
  }),
});

export type AppRouter = typeof appContractRouter;
export type AppHandlers = InferRouterHandlers<AppRouter>;

// 2. サーバー側でのハンドラ実装注入
const handlers: AppHandlers = {
  items: {
    getById: ({input}) => ({
      id: input.id,
      name: 'Sample',
    }),
  },
};

export const implementedRouter = implementRouter(appContractRouter, handlers);
```

### エクスポート一覧

| シンボル                | 用途                                                                                          |
| ----------------------- | --------------------------------------------------------------------------------------------- |
| `notImplemented`        | スタブ契約ルーター用の未実装 resolver（直接実行時は `NOT_IMPLEMENTED` の `TRPCError` を送出） |
| `implementRouter`       | スタブ契約ルーターの設定を維持したまま実ハンドラ群をバインドした tRPC ルーターを生成          |
| `InferRouterHandlers`   | ルーター（またはルーターレコード）から再帰的に実装ハンドラオブジェクト型を推論                |
| `InferProcedureHandler` | 単一プロシージャから実装ハンドラ関数型を推論                                                  |
