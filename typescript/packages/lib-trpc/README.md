# `@stardustsorcery/lib-trpc`

フレームワーク非依存の tRPC v11 スタブ契約ルーターおよびハンドラ注入ユーティリティパッケージです。契約（入出力スキーマ・ミドルウェア・ルーター構造）とサーバー実装を分離し、フロントエンド／クライアントとバックエンド間でサーバー実装詳細を持ち込まずにルーター型を共有できます。

## インストール

```bash
pnpm add @stardustsorcery/lib-trpc @trpc/server
```

Peer dependencies: `@trpc/server`（`^11.0.0`）

## 提供機能

### スタブ契約ルーターの定義と実装注入（`notImplemented`, `InferRouterHandlers`, `implementRouter`）

1. **契約定義**: `notImplemented` をプレースホルダ resolver として渡し、入出力スキーマとプロシージャ階層のみを持つスタブルーターを定義します。
2. **ハンドラ型推論**: `InferRouterHandlers<typeof appContractRouter>`（または単一プロシージャ用の `InferProcedureHandler<TProcedure, TContext>`）で実装側が満たすべきハンドラ型（ネストされたサブルーターを含む）を自動推論します。
3. **ハンドラ注入**: `implementRouter(appContractRouter, handlers)` で、`input` / `output` バリデーション・`meta`・カスタム middleware 設定を維持したまま実ハンドラをバインドした実行可能ルーターを生成します（ルートまたはサブルーター単位でクラスインスタンスを渡した場合、メソッド内の `this` は該当インスタンスへ自動バインドされます）。

```ts
import {
  implementRouter,
  notImplemented,
  type InferProcedureHandler,
  type InferRouterHandlers,
} from '@stardustsorcery/lib-trpc';
import {initTRPC} from '@trpc/server';
import {z} from 'zod'; // サンプルでは Zod v4 を使用

interface RequestContext {
  readonly requestId: string;
}

const t = initTRPC.context<RequestContext>().create();

// 1. 契約ルーター定義（クライアント側は `import type { AppRouter }` で型のみ共有可能）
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
export type GetItemByIdHandler = InferProcedureHandler<
  AppRouter['_def']['record']['items']['_def']['record']['getById'],
  RequestContext
>;

// 2. サーバー側でのハンドラ実装注入
const getById: GetItemByIdHandler = ({input}) => ({
  id: input.id,
  name: 'Sample',
});

const handlers: AppHandlers = {
  items: {
    getById,
  },
};

export const implementedRouter = implementRouter(appContractRouter, handlers);
```

### 設計上の制約と注意点

- **`.input(...)` スキーマに型変換（`transform` 等）を置かない（責務分離）**: `@trpc/server` のビルド済みプロシージャ型（`AnyProcedure`）はクライアント入力型（`z.input<TSchema>`）のみを保持し、変換後の出力型（`z.output<TSchema>`）を型情報として保持しません。そのため `.input(...)` に `.transform(...)`・`z.coerce`・`.default(...)` 等の入出力型が変化する変換を含めても、`InferRouterHandlers` / `InferProcedureHandler` の `input` 型推論には反映されません。契約の `input` スキーマには純粋なデータ構造とバリデーション制約のみを定義し、データ変換やデフォルト補完はハンドラ／ユースケース層で行う責務分離を前提としています。
- **`.output(...)` の明示指定**: `notImplemented` の戻り値型は `never` のため、`.output(...)` を省略したプロシージャでは出力型が `never` と推論されます。各プロシージャには `.output(...)` スキーマ（または `.query<TOutput>(notImplemented)` 等の型引数）を指定してください。
- **Middleware によるコンテキスト拡張と `TContext`**: `.use(middleware)` や `.meta(...)` は `implementRouter` 後もランタイムでそのまま実行されますが、ビルド済みプロシージャ型には middleware のコンテキスト拡張差分が保持されないため、`InferRouterHandlers<TRouter, TContext>` の `ctx` 型はルートコンテキスト型（または第 2 型引数 `TContext`）で推論されます。
- **非対応の tRPC 機能**: `lazy()` による遅延ロードサブルーターおよび `experimental_caller` には対応していません。また契約ルーター自体をブラウザ等の非サーバー環境でランタイム値として import する場合は、`initTRPC` の `.create({ allowOutsideOfServer: true })` を指定してください。

### エクスポート一覧

| シンボル                | 種別         | 用途                                                                                          |
| ----------------------- | ------------ | --------------------------------------------------------------------------------------------- |
| `notImplemented`        | 関数         | スタブ契約ルーター用の未実装 resolver（直接実行時は `NOT_IMPLEMENTED` の `TRPCError` を送出） |
| `implementRouter`       | 関数         | スタブ契約ルーターの設定を維持したまま実ハンドラ群をバインドした tRPC ルーターを生成          |
| `InferRouterHandlers`   | 型（`type`） | ルーター（またはルーターレコード）から再帰的に実装ハンドラオブジェクト型を推論                |
| `InferProcedureHandler` | 型（`type`） | 単一プロシージャとコンテキスト型 `TContext` から実装ハンドラ関数型を推論                      |
