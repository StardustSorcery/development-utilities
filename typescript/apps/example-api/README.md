# `@stardustsorcery/example-api`

本ワークスペースの共通パッケージ群（AppCore・REST・tRPC・共通エラー）を統合テストで網羅的に検証するためのプライベート NestJS アプリケーションです。

- [`@stardustsorcery/lib-common`](../../packages/lib-common/README.md): 抽象基底エラー `BaseError`（`isBaseError`, `retryable`）と共通エラー `ResourceNotFoundError`
- [`@stardustsorcery/nestjs-lib-appcore`](../../packages/nestjs-lib-appcore/README.md): `@nestjs/terminus` ベースの Kubernetes Liveness（`/livez`）・Readiness（`/readyz`）プローブと動的状態制御 `HealthStateService`
- [`@stardustsorcery/nestjs-lib-appcore-rest`](../../packages/nestjs-lib-appcore-rest/README.md): Zod v4 スキーマを Single Source of Truth とした REST 入出力検証・レスポンス整形・OpenAPI 3.0 自動生成（`@ZodBody`, `@ZodQuery`, `@ZodParams`, `@ZodResponse`, `setupSwagger`）
- [`@stardustsorcery/lib-trpc`](../../packages/lib-trpc/README.md): スタブ契約ルーター定義（`notImplemented`）、ハンドラ型推論（`InferRouterHandlers`, `InferProcedureHandler`）、契約設定を維持したハンドラ注入（`implementRouter`）
- [`@stardustsorcery/nestjs-lib-appcore-trpc`](../../packages/nestjs-lib-appcore-trpc/README.md): NestJS DI コンテナ管理のコンテキストファクトリ・分割ハンドラ合成・エラーフックを Express ミドルウェアとしてマウントする動的モジュール（`TrpcModule`, `TrpcContextFactory`）

## ディレクトリ構成

```text
src/
├── usecase/                 # プロトコル非依存の UseCase 層・ドメイン例外（BaseError 派生）
├── presentation/
│   ├── schemas/             # REST・tRPC 間で共有する Zod v4 入出力スキーマ
│   ├── rest/                # REST API コントローラ・モジュール
│   └── trpc/                # tRPC スタブ契約ルーター・ContextFactory・分割 Handler・モジュール
└── integration-test/        # 全パッケージを横断検証する統合テストスイート
```

## HTTP / REST エンドポイント一覧

| Method   | Path             | 説明                                                                          |
| -------- | ---------------- | ----------------------------------------------------------------------------- |
| `GET`    | `/livez`         | Kubernetes Liveness Probe（`globalPrefix` 非依存・Swagger 非掲載）            |
| `GET`    | `/readyz`        | Kubernetes Readiness Probe（`HealthStateService` + ストレージ状態）           |
| `GET`    | `/docs`          | Swagger UI                                                                    |
| `GET`    | `/docs-json`     | OpenAPI 3.0 JSON 仕様                                                         |
| `GET`    | `/api/tasks`     | タスク一覧取得（`?status=...&search=...&limit=...&offset=...`、内部属性除去） |
| `GET`    | `/api/tasks/raw` | 生タスク一覧取得（`@ZodResponse({ validate: false })` による実行時検証省略）  |
| `GET`    | `/api/tasks/:id` | UUID 指定でタスク取得                                                         |
| `POST`   | `/api/tasks`     | タスク作成                                                                    |
| `PATCH`  | `/api/tasks/:id` | タスク更新                                                                    |
| `DELETE` | `/api/tasks/:id` | タスク削除                                                                    |

## tRPC プロシージャ一覧（ベースパス `/trpc`）

| Procedure       | Type       | Auth (`x-actor-id`) | 説明                                                    |
| --------------- | ---------- | ------------------- | ------------------------------------------------------- |
| `ping`          | `query`    | 不要                | トップレベル疎通確認（出力スキーマによる内部属性除去）  |
| `meta.whoami`   | `query`    | 不要                | `TrpcContextFactory` が構築したコンテキスト情報の確認   |
| `tasks.list`    | `query`    | 不要                | フィルタ・ページネーション付きタスク一覧取得            |
| `tasks.getById` | `query`    | 不要                | UUID 指定でタスク取得（不在時は `NOT_FOUND`）           |
| `tasks.create`  | `mutation` | 必須                | タスク作成（未認証 `UNAUTHORIZED` / 重複時 `CONFLICT`） |
| `tasks.update`  | `mutation` | 必須                | タスク更新（`NOT_FOUND` / `CONFLICT` ラップ）           |
| `tasks.remove`  | `mutation` | 必須                | タスク削除（不在時は `NOT_FOUND`）                      |

## 統合テスト構成（`src/integration-test/`）

- `appcore-health.integration.spec.ts`: `/livez`・`/readyz` のルートマウント（`globalPrefix` 非適用・OpenAPI 非汚染）、`HealthStateService` による NestJS アプリ内からの動的 UP / DOWN 切替、カスタム DI Readiness インジケータ連動を検証
- `rest.integration.spec.ts`: Swagger / OpenAPI 3.0 生成、クエリ型変換・デフォルト値・400 エラー構造、`@ZodResponse` の内部フィールド除去と `validate: false`、レスポンス契約違反時の fail-closed 500、UseCase エラーラップを検証
- `trpc.integration.spec.ts`: スタブ契約の `NOT_IMPLEMENTED`、`@trpc/client` + `httpBatchLink` バッチ通信、`TrpcContextFactory` の DI 解決、`.meta()` + middleware 維持（`UNAUTHORIZED`）、入出力検証と内部フィールド除去、`onError` + `isBaseError` 記録、`TrpcModule.register` 同期登録および `ApplicationContext` 初期化を検証
- `cross-protocol.integration.spec.ts`: REST・tRPC 間の同一 UseCase 状態共有、ドメイン制約エラーの一貫性、および `/api`・`/trpc`・`/docs`・`/livez`・`/readyz` の名前空間分離を検証

## 実行コマンド

`typescript/` ディレクトリから実行します：

```bash
# ウォッチモード起動（既定 PORT=3000）
pnpm --filter @stardustsorcery/example-api dev

# 統合テスト・単体テスト実行
pnpm --filter @stardustsorcery/example-api test

# ビルドして本番起動
pnpm --filter @stardustsorcery/example-api build
pnpm --filter @stardustsorcery/example-api start
```
