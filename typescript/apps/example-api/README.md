# `@stardustsorcery/example-api`

本ワークスペースの共通パッケージ群（6 カテゴリ命名体系に基づくユニバーサルコア `lib-common`、tRPC 共有契約基盤 `lib-trpc`、および NestJS ランタイム基盤 `nestjs-lib-appcore*`）を `peerDependencies` 一元化・再エクスポート禁止方針のもと単一アプリケーションへ明示統合し、エンドツーエンド統合テストで網羅的に検証するためのプライベート NestJS リファレンスアプリケーションです。

- [`@stardustsorcery/lib-common`](../../packages/lib-common/README.md): トランスポート非依存のセマンティックエラー階層（`BaseError` / `ConflictError` / `ResourceNotFoundError` 等 12 カテゴリ・`isBaseError`）、相関 ID サニタイズ・生成、URL パス正規化・pathname 抽出、ユニバーサル構造化ロギング
- [`@stardustsorcery/nestjs-lib-appcore`](../../packages/nestjs-lib-appcore/README.md): `AppCoreModule`（`AsyncLocalStorage` ベースの `RequestContextModule` + 相関 ID 自動付与 `AppCoreLogger` + Kubernetes `/livez`・`/readyz`・`/startupz` プローブ & `SIGTERM` ドレイン制御 `HealthModule`）
- [`@stardustsorcery/nestjs-lib-appcore-rest`](../../packages/nestjs-lib-appcore-rest/README.md): RFC 9457 Problem Details（`application/problem+json`）グローバル例外フィルタ（`AppCoreRestModule`）と、Zod v4 スキーマを Single Source of Truth とした REST 入出力検証・OpenAPI 3.0 生成（`@ZodBody`, `@ZodQuery`, `@ZodParams`, `@ZodResponse`, `@ApiProblemResponse`, `setupSwagger`）
- [`@stardustsorcery/lib-trpc`](../../packages/lib-trpc/README.md): 契約用 tRPC 初期化・型注釈不要のポータブルスタブ契約定義（`createContractTrpc` の引数なし `.query()` / `.mutation()` および後方互換 `stubQuery`, `stubMutation`）、ハンドラ型推論（`InferRouterHandlers`, `InferRouterProcedureHandler`）、メソッド束縛（`bindHandlerMethod`）、`BaseError` 自動変換 & 5xx マスキング整形（`implementRouter`, `createTrpcErrorFormatter`）
- [`@stardustsorcery/nestjs-lib-appcore-trpc`](../../packages/nestjs-lib-appcore-trpc/README.md): NestJS DI コンテナ・`RequestContextService`・`HttpException` / `BaseError` 自動変換・Express `/trpc` エラー分離ミドルウェアを統合する tRPC サーバー動的モジュール（`TrpcModule`）
- [`@stardustsorcery/vitest-config`](../../packages/vitest-config/README.md): `unplugin-swc` デコレータメタデータ変換・`reflect-metadata` 自動プリロードを備えた NestJS 向け共有 Vitest 設定プリセット（`@stardustsorcery/vitest-config/nestjs`）

## ディレクトリ構成

```text
src/
├── usecase/                 # プロトコル非依存の UseCase 層・ドメイン例外（ConflictError / ResourceNotFoundError）
├── presentation/
│   ├── schemas/             # REST・tRPC 間で単一定義を共有する Zod v4 入出力スキーマ
│   ├── rest/                # 手動 try/catch ゼロの REST コントローラ・モジュール
│   └── trpc/                # tRPC スタブ契約ルーター・ContextFactory・分割 Handler・TrpcModule.forRoot 構成
└── integration-test/        # 全パッケージを横断検証する統合テストスイート・共通ハーネス
```

## HTTP / REST エンドポイント一覧

| Method   | Path             | 説明                                                                           |
| -------- | ---------------- | ------------------------------------------------------------------------------ |
| `GET`    | `/livez`         | Kubernetes Liveness Probe（`globalPrefix` 非依存・ドレイン中も `200 OK`）      |
| `GET`    | `/readyz`        | Kubernetes Readiness Probe（`HealthStateService` + ストレージ状態 + ドレイン） |
| `GET`    | `/startupz`      | Kubernetes Startup Probe（起動ウォームアップ完了制御）                         |
| `GET`    | `/docs`          | Swagger UI（`setupSwagger({ enabled: false })` で本番無効化可）                |
| `GET`    | `/docs-json`     | OpenAPI 3.0 JSON 仕様（`ProblemDetails` コンポーネント自動登録）               |
| `GET`    | `/api/tasks`     | タスク一覧取得（`?status=...&search=...&limit=...&offset=...`、内部属性除去）  |
| `GET`    | `/api/tasks/raw` | 生タスク一覧取得（`@ZodResponse({ validate: false })` による実行時検証省略）   |
| `GET`    | `/api/tasks/:id` | UUID 指定でタスク取得（不在時は RFC 9457 `404 application/problem+json`）      |
| `POST`   | `/api/tasks`     | タスク作成（重複時は RFC 9457 `409 DUPLICATE_TASK_TITLE`）                     |
| `PATCH`  | `/api/tasks/:id` | タスク更新（`404` / `409` 自動変換）                                           |
| `DELETE` | `/api/tasks/:id` | タスク削除（ボディなし `@ZodResponse({ status: 204 })`）                       |

## tRPC プロシージャ一覧（ベースパス `/trpc`）

| Procedure       | Type       | Auth (`x-actor-id`) | 説明                                                                         |
| --------------- | ---------- | ------------------- | ---------------------------------------------------------------------------- |
| `ping`          | `query`    | 不要                | 分割クラスの `bindHandlerMethod` 束縛と出力スキーマ内部属性除去確認          |
| `meta.whoami`   | `query`    | 不要                | `RequestContextService` 連携コンテキスト（`requestId` 等）の確認             |
| `tasks.list`    | `query`    | 不要                | REST と同一の `listTasksQuerySchema` を共有した一覧取得                      |
| `tasks.getById` | `query`    | 不要                | UUID 指定でタスク取得（不在時は自動 `NOT_FOUND`）                            |
| `tasks.create`  | `mutation` | 必須                | REST と同一の `createTaskSchema` を共有した作成（`UNAUTHORIZED`/`CONFLICT`） |
| `tasks.update`  | `mutation` | 必須                | タスク更新（手動 `try/catch` なしで `NOT_FOUND` / `CONFLICT` 変換）          |
| `tasks.remove`  | `mutation` | 必須                | タスク削除（不在時は自動 `NOT_FOUND`）                                       |

## 統合テスト構成（`src/integration-test/`）

- `appcore-health.integration.spec.ts`: `/livez`・`/readyz`・`/startupz` のルートマウントと OpenAPI 非汚染、`X-Request-Id` 返却、起動ウォームアップ待機、`SIGTERM` グレースフルシャットダウン中の `/readyz` `503 (shutting_down)` と `/livez` `200 OK` 維持を検証
- `rest.integration.spec.ts`: OpenAPI 3.0 スキーマと実レスポンス（200/201/400/404/409）の完全整合、`setupSwagger({ enabled: false })`、RFC 9457 `application/problem+json`（`instance` / `detail` からのクエリ秘匿情報除去・不正 JSON `400`）、`@ZodResponse` 未知フィールド除去、5xx 内部メッセージ秘匿とサーバー `onError` 記録を検証
- `trpc.integration.spec.ts`: `createContractTrpc` スタブプロシージャ（`.query()` / `.mutation()`）の `NOT_IMPLEMENTED` と middleware 維持、`TrpcModule.forRoot` + `httpBatchLink` バッチ通信、`bindHandlerMethod`、共有スキーマのデフォルト値適用、構造化 `data.errors`、5xx 秘匿化と `onError` 原文記録、不正 JSON `POST /trpc/*` の `PARSE_ERROR (-32700)` 分離、スタンドアロン `ApplicationContext` を検証
- `cross-protocol.integration.spec.ts`: REST・tRPC 間の `TaskUseCase` 状態共有、`x-request-id` の自動採番・伝播・不正値サニタイズ・`AsyncLocalStorage` 伝播、`BaseError` 全 12 カテゴリ＋NestJS `HttpException`（`Retry-After` および 5xx `expose: true` メンテナンス通知を含む）のプロトコル横断パリティ、および `/api`・`/trpc`・`/docs`・`/livez`・`/readyz`・`/startupz` の名前空間・フィルタ非干渉を検証

## 実行コマンド

`typescript/` ディレクトリから実行します：

```bash
# ウォッチモード起動（既定 PORT=3000）
pnpm --filter @stardustsorcery/example-api dev

# 統合テスト・単体テスト実行（Vitest + SWC）
pnpm --filter @stardustsorcery/example-api test

# ビルドして本番起動
pnpm --filter @stardustsorcery/example-api build
pnpm --filter @stardustsorcery/example-api start
```
