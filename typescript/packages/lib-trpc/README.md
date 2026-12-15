# `@stardustsorcery/lib-trpc`

フレームワーク非依存・HTTP アダプタ非依存の tRPC v11 スタブ契約ルーター・ハンドラ注入・エラーマッピング／安全エラー整形パッケージです。

- **やること**:
  1. 契約（入出力スキーマ・`.meta()`・カスタム middleware・ルーター構造）とサーバー実装の分離（`stubQuery`, `stubMutation`, `InferRouterHandlers`, `InferRouterProcedureHandler`, `bindHandlerMethod`, `implementRouter`）。
  2. `@stardustsorcery/lib-common` のセマンティック例外（`BaseError` 12 カテゴリ）から `TRPCError` への決定論的マッピング（`toTrpcError`, `isServerTrpcErrorCode`）およびフレームワーク例外拡張用の `mapError` / `createMappedTrpcError`。
  3. 5xx 内部エラーメッセージとスタックトレースの漏洩を既定で防止し、`appCode`・`requestId`・`retryable`・`retryAfterSeconds`・構造化 `errors: ValidationIssue[]` を付与する `createTrpcErrorFormatter`。
- **やらないこと**: NestJS DI・NestJS `HttpException` 変換・Express ミドルウェアマウント（これらは `@stardustsorcery/nestjs-lib-appcore-trpc` の責務）、`@trpc/server` 標準 API（`initTRPC`, `mergeRouters`, クライアントリンク等）の再実装。

## インストール

```bash
pnpm add @stardustsorcery/lib-trpc @stardustsorcery/lib-common @trpc/server
```

Peer dependencies: `@stardustsorcery/lib-common`（`^1.0.0`）, `@trpc/server`（`^11.0.0`）

## 提供機能

### 1. スタブ契約ルーター定義とハンドラ注入（`stubQuery`, `stubMutation`, `implementRouter`）

`stubQuery` / `stubMutation` を使うことで、`.input(...)` に `.default(...)`・`z.coerce`・`.transform(...)` を含むスキーマ（REST と共有するクエリ・作成 DTO スキーマ等）を渡しても、**クライアント側には変換前入力型（`z.input`）、サーバーハンドラ側にはパース済み出力型（`z.output`）および middleware 拡張後の `ctx` 型**が正確に推論されます。

```ts
import {
  bindHandlerMethod,
  createTrpcErrorFormatter,
  implementRouter,
  stubMutation,
  stubQuery,
  type InferRouterHandlers,
  type InferRouterProcedureHandler,
} from '@stardustsorcery/lib-trpc';
import {initTRPC} from '@trpc/server';
import {z} from 'zod';

interface RequestContext {
  readonly requestId: string;
}

const t = initTRPC.context<RequestContext>().create({
  allowOutsideOfServer: true,
  errorFormatter: createTrpcErrorFormatter<RequestContext>(),
});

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

### 2. 自動エラー変換と安全なエラーフォーマッタ（`toTrpcError`, `createTrpcErrorFormatter`）

`implementRouter(stubRouter, handlers, options?)`（`options`: `{ mapError?, includeStack?, resolveRequestId? }`）はプロシージャの middleware・resolver 内で送出された `@stardustsorcery/lib-common` の `BaseError`（および `options.mapError` で変換されたフレームワーク例外）を自動的に `TRPCError` へ変換し、既定で `createTrpcErrorFormatter`（`includeStack: false`）を適用します。

- **5xx / `expose: false` マスキング**: サーバー側の `onError` フックには元の `error.message` と `error.cause` をそのまま渡してログ・監視を可能にしつつ、クライアントへ返却する JSON の `message` は安全な公開メッセージ（`'Internal server error'` 等、明示的に `expose: true` を指定したメンテナンス通知等を除く）へマスクし、スタックトレースや出力スキーマ検証失敗の内部詳細を漏洩しません。
- **4xx 構造化バリデーションエラー**: `.input(...)` の Zod / Standard Schema v1 検証エラーや `ValidationError` / `UnprocessableError` に対し、バリデータ内部 AST コードを除去した `data.errors: readonly ValidationIssue[]`（`{ path?, message }`）と `data.appCode: 'VALIDATION_FAILED'` を付与します。

### 設計上の制約

- `lazy()` による遅延ロードサブルーター、`experimental_caller`、および `subscription` プロシージャは非対応であり、`implementRouter` 呼び出し時に明示エラーを送出します。
