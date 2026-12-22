# `@stardustsorcery/lib-trpc`

フレームワーク非依存・HTTP アダプタ非依存の tRPC v11 スタブ契約ルーター・ハンドラ注入・エラーマッピング／安全エラー整形パッケージです。

- **やること**:
  1. 契約（入出力スキーマ・`.meta()`・カスタム middleware・ルーター構造）の安全な初期化（`createContractTrpc` — `allowOutsideOfServer: true`・`isDev: false`・`createTrpcErrorFormatter()` を既定適用）およびサーバー実装との分離（`stubQuery`, `stubMutation`, `InferRouterHandlers`, `InferRouterProcedureHandler`, `bindHandlerMethod`, `implementRouter`）。
  2. `@stardustsorcery/lib-common` のセマンティック例外（`BaseError` 12 カテゴリ）から `TRPCError` への決定論的マッピング（`toTrpcError`, `isServerTrpcErrorCode`）およびフレームワーク例外拡張用の `mapError` / `createMappedTrpcError`。
  3. 5xx 内部エラーメッセージとスタックトレースの漏洩を既定で防止し、`appCode`・`requestId`・`retryable`・`retryAfterSeconds`・構造化 `errors: ValidationIssue[]` を付与する `createTrpcErrorFormatter` と、クライアント境界等での構造検証用型ガード `isStandardTrpcErrorData`。
- **やらないこと**: `@stardustsorcery/lib-common` や `@trpc/server` シンボルの再エクスポート（`export *` 無）、NestJS DI・NestJS `HttpException` 変換・Express ミドルウェアマウント（`@stardustsorcery/nestjs-lib-appcore-trpc` の責務）、フレームワーク別 tRPC クライアント統合（`@stardustsorcery/nestjs-lib-trpc` / `@stardustsorcery/vite-react-lib-trpc` の責務）、`@trpc/server` 標準ルーター機構（`mergeRouters` 等）の独自再実装。

## インストール

```bash
pnpm add @stardustsorcery/lib-trpc @stardustsorcery/lib-common @trpc/server
```

Peer dependencies: `@stardustsorcery/lib-common`（`^1.0.0`）, `@trpc/server`（`^11.0.0`）

> NestJS サーバーへのマウントには [`@stardustsorcery/nestjs-lib-appcore-trpc`](../nestjs-lib-appcore-trpc/README.md)、NestJS DI クライアントには [`@stardustsorcery/nestjs-lib-trpc`](../nestjs-lib-trpc/README.md)、Vite + React クライアントには [`@stardustsorcery/vite-react-lib-trpc`](../vite-react-lib-trpc/README.md) と本パッケージを `peerDependencies` として組み合わせて利用します。

## 提供機能

### 1. スタブ契約ルーター初期化・定義とハンドラ注入（`createContractTrpc`, `stubQuery`, `stubMutation`, `implementRouter`）

`createContractTrpc()`（またはコンテキスト型・メタデータ型を指定する `createContractTrpc<TContext, TMeta>(options?)`）を使うことで、契約パッケージごとに手動記述すると漏れやすい `allowOutsideOfServer: true`（ブラウザ等の非サーバー環境での契約モジュール評価許可）および `errorFormatter: createTrpcErrorFormatter()`（ルーターの `$types.errorShape` への `StandardTrpcErrorShape` 焼き込み）を 1 行で一貫して適用できます。

さらに `stubQuery` / `stubMutation` を使うことで、`.input(...)` に `.default(...)`・`z.coerce`・`.transform(...)` を含むスキーマ（REST と共有するクエリ・作成 DTO スキーマ等）を渡しても、**クライアント側には変換前入力型（`z.input`）、サーバーハンドラ側にはパース済み出力型（`z.output`）および middleware 拡張後の `ctx` 型**が正確に推論されます。

```ts
import {
  bindHandlerMethod,
  createContractTrpc,
  implementRouter,
  stubMutation,
  stubQuery,
  type InferRouterHandlers,
  type InferRouterProcedureHandler,
} from '@stardustsorcery/lib-trpc';
import {z} from 'zod';

interface RequestContext {
  readonly requestId: string;
}

// 引数なし `createContractTrpc()` も可（TContext / TMeta は任意指定）
const t = createContractTrpc<RequestContext>();

const createItemSchema = z.object({
  name: z.string().trim().min(1),
  status: z.enum(['todo', 'done']).default('todo'),
});
const itemSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  status: z.enum(['todo', 'done']),
});

// 1. 契約ルーター定義（クライアント側は `import type { AppRouter }` で型共有）
export const appContractRouter = t.router({
  ping: stubQuery(t.procedure.output(z.object({ok: z.literal(true)}))),
  items: t.router({
    create: stubMutation(
      t.procedure.input(createItemSchema).output(itemSchema),
    ),
  }),
});

export type AppRouter = typeof appContractRouter;
export type AppHandlers = InferRouterHandlers<AppRouter>;
export type CreateItemHandler = InferRouterProcedureHandler<
  AppRouter,
  'items.create'
>;

// 2. 分割クラスを含むサーバーハンドラ注入
class PingService {
  private readonly ok = true as const;
  ping() {
    return {ok: this.ok};
  }
}

const pingService = new PingService();

export const implementedRouter = implementRouter(appContractRouter, {
  ping: bindHandlerMethod(pingService, 'ping'),
  items: {
    create: ({input}) => ({
      id: '11111111-1111-4111-8111-111111111111',
      name: input.name,
      status: input.status,
    }),
  },
});
```

### 2. 自動エラー変換・安全なエラーフォーマッタ・型ガード（`toTrpcError`, `createTrpcErrorFormatter`, `isStandardTrpcErrorData`）

`implementRouter(stubRouter, handlers, options?)`（`options`: `{ mapError?, includeStack?, resolveRequestId? }`）はプロシージャの middleware・resolver 内で送出された `@stardustsorcery/lib-common` の `BaseError`（および `options.mapError` で変換されたフレームワーク例外）を自動的に `TRPCError` へ変換し、既定で `createTrpcErrorFormatter`（`includeStack: false`）を適用します。

- **5xx / `expose: false` マスキング**: サーバー側の `onError` フックには元の `error.message` と `error.cause` をそのまま渡してログ・監視を可能にしつつ、クライアントへ返却する JSON の `message` は安全な公開メッセージ（`'Internal server error'` 等、明示的に `expose: true` を指定したメンテナンス通知等を除く）へマスクし、スタックトレースや出力スキーマ検証失敗の内部詳細を漏洩しません。
- **4xx 構造化バリデーションエラー**: `.input(...)` の Zod / Standard Schema v1 検証エラーや `ValidationError` / `UnprocessableError` に対し、バリデータ内部 AST コードを除去した `data.errors: readonly ValidationIssue[]`（`{ path?, message }`）と `data.appCode: 'VALIDATION_FAILED'` を付与します。
- **ワイヤーエラーペイロード検証（`isStandardTrpcErrorData`）**: `isStandardTrpcErrorData(value: unknown): value is StandardTrpcErrorData` により、受信したエラーの `data` が `StandardTrpcErrorData`（有効な `code: TRPC_ERROR_CODE_KEY`, 有限整数 `httpStatus`, および各任意フィールドの型整合性）を満たすかを実行時に安全に検証できます（`nestjs-lib-trpc` および `vite-react-lib-trpc` の `extractTrpcClientErrorData` からも DRY に共通利用されます）。

### 設計上の制約

- `lazy()` による遅延ロードサブルーター、`experimental_caller`、および `subscription` プロシージャは非対応であり、`implementRouter` 呼び出し時に明示エラーを送出します。

## 主なエクスポート一覧

| シンボル                                                          | 用途                                                                                                             |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `createContractTrpc` / `ContractTrpcOptions` / `ContractTrpcRoot` | `allowOutsideOfServer: true` と `StandardTrpcErrorShape` を既定適用した契約用 tRPC ルートビルダー初期化ヘルパー  |
| `stubQuery` / `stubMutation`                                      | パース済み `z.output` 型と middleware `ctx` 型を保持する契約専用スタブプロシージャ定義関数                       |
| `implementRouter` / `ImplementRouterOptions`                      | スタブ契約ルーターへサーバーハンドラ実装と自動例外変換・エラー整形を注入する関数・設定型                         |
| `bindHandlerMethod`                                               | 分割サービスクラスのメソッドを `this` 束縛を維持したままハンドラとして渡すヘルパー関数                           |
| `InferRouterHandlers` / `InferRouterProcedureHandler`             | 契約ルーター全体またはドット区切りパス指定のプロシージャハンドラ型推論ユーティリティ                             |
| `createTrpcErrorFormatter` / `formatStandardTrpcErrorShape`       | 5xx 秘匿化・相関 `requestId`・構造化 `ValidationIssue[]` 付与を行う tRPC v11 `errorFormatter` 生成・整形         |
| `StandardTrpcErrorData` / `StandardTrpcErrorShape`                | `createTrpcErrorFormatter` が出力する標準 `data` ペイロード型およびワイヤーエラー形状型                          |
| `isStandardTrpcErrorData`                                         | 任意の値が `StandardTrpcErrorData` 構造を満たすかを判定する実行時型ガード                                        |
| `isServerTrpcErrorCode`                                           | `TRPC_ERROR_CODE_KEY` が 5xx 系サーバーエラーコードかどうかを判定する関数                                        |
| `toTrpcError` / `createMappedTrpcError` / `TrpcErrorMapper`       | `BaseError` -> `TRPCError` 決定論的変換およびフレームワーク例外用のメタデータ付き `TRPCError` 生成ユーティリティ |
| `getTrpcErrorMetadata` / `TrpcErrorMetadata`                      | `createMappedTrpcError` で付与された公開境界・`appCode`・`retryable` 等のメタデータ取得関数・型                  |
