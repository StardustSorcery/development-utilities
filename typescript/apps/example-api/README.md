# `@stardustsorcery/example-api`

本ワークスペースの共通パッケージ群（Clean Architecture 準拠の 5 カテゴリ / 4 レイヤー命名体系）を `peerDependencies` 一元化・`export *` 再エクスポート禁止方針のもと単一 NestJS アプリケーションへ明示統合し、エンドツーエンド統合テストで網羅的に検証するためのプライベートリファレンスアプリケーションです。

- [`@stardustsorcery/lib-common`](../../packages/lib-common/README.md)（**L1 `domain` / 全層**）: トランスポート非依存のセマンティックエラー階層（`BaseError` / `ConflictError` / `ResourceNotFoundError` 等 12 カテゴリ・`isBaseError`）、相関 ID・W3C `traceparent` パース、URL パス正規化、ユニバーサル構造化ロギング
- [`@stardustsorcery/nestjs-lib-common`](../../packages/nestjs-lib-common/README.md)（**L2 `usecase` / `infra` 層**）: `@nestjs/core` / Express 非依存の `AsyncLocalStorage<RequestContext>`（`RequestContextService`）および構造化ロギング DI 統合（`LoggingModule`, `@InjectLogger()`, `NestLoggerService`）
- [`@stardustsorcery/lib-trpc`](../../packages/lib-trpc/README.md)（**L3a `contract` 層**）: 契約用 tRPC 初期化・型注釈不要のポータブルスタブ契約定義（`createContractTrpc` の引数なし `.query()` / `.mutation()` および後方互換 `stubQuery`, `stubMutation`）、ハンドラ型推論（`InferRouterHandlers`, `InferRouterProcedureHandler`）、メソッド束縛（`bindHandlerMethod`）、`BaseError` 自動変換 & 5xx マスキング整形（`implementRouter`, `createTrpcErrorFormatter`）
- [`@stardustsorcery/nestjs-lib-rest`](../../packages/nestjs-lib-rest/README.md)（**L3b `presentation/rest` 層**）: RFC 9457 Problem Details（`application/problem+json`）グローバル例外フィルタ（`RestModule` — `host.getType() !== 'http'` 保護・Express マウントパスレジストリ動的除外）と、Zod v4 スキーマを Single Source of Truth とした REST 入出力検証・OpenAPI 3.0 生成（`@ZodBody`, `@ZodQuery`, `@ZodParams`, `@ZodResponse`, `@ApiProblemResponse`, `setupSwagger`）
- [`@stardustsorcery/nestjs-lib-trpc`](../../packages/nestjs-lib-trpc/README.md)（**L3b `presentation/trpc` & `infra` クライアント層**）: `./server`（`TrpcModule` — DI ハンドラ解決・`RequestContextService` 連携・`HttpException` / `BaseError` 自動変換・Express `/trpc` エラー分離・マウントパス登録）および `./client`（`createNestTrpcClient` — 統合テストクライアント・相関 ID 自動伝播）
- [`@stardustsorcery/nestjs-lib-appcore`](../../packages/nestjs-lib-appcore/README.md)（**L4 `app` コンポジションルート & `./testing`**）: `AppCoreModule`（`LoggingModule` + HTTP `X-Request-Id` & `traceparent` 入口 `RequestContextModule` + Kubernetes `/livez`・`/readyz`・`/startupz` & `SIGTERM` ドレイン `HealthModule` + `AppLifecycleService`）、1 行起動ランナー `startNestApp(AppModule)`、および `./testing` の `createNestTestApp`
- [`@stardustsorcery/vitest-config`](../../packages/vitest-config/README.md): `unplugin-swc` デコレータメタデータ変換・`reflect-metadata` 自動プリロードを備えた NestJS 向け共有 Vitest 設定プリセット（`@stardustsorcery/vitest-config/nestjs`）

## ディレクトリ構成（Clean Architecture レイヤー分離）

```text
src/
├── main.ts                  # L4 App 層: void startNestApp(AppModule) による 1 行ブートストラップ
├── app.module.ts            # L4 App 層: AppCoreModule.forRoot + RestModule.forRoot + Presentation モジュール配線
├── usecase/                 # L1/L2 UseCase 層: appcore / HTTP 非依存（lib-common + nestjs-lib-common のみ参照）
├── presentation/
│   ├── schemas/             # REST・tRPC 間で単一定義を共有する Zod v4 入出力スキーマ
│   ├── rest/                # L3b REST 層: @stardustsorcery/nestjs-lib-rest による手動 try/catch ゼロの Controller
│   └── trpc/                # L3a/L3b tRPC 層: lib-trpc 契約ルーター + @stardustsorcery/nestjs-lib-trpc/server
└── integration-test/        # createNestTestApp + createNestTrpcClient による全パッケージ横断 E2E 統合テスト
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
- `trpc.integration.spec.ts`: `createContractTrpc` スタブプロシージャ（`.query()` / `.mutation()`）の `NOT_IMPLEMENTED` と middleware 維持、`TrpcModule.forRoot` + `createNestTrpcClient`（`batch: true`）バッチ通信、`bindHandlerMethod`、共有スキーマのデフォルト値適用、構造化 `data.errors`、5xx 秘匿化と `onError` 原文記録、不正 JSON `POST /trpc/*` の `PARSE_ERROR (-32700)` 分離、スタンドアロン `ApplicationContext` を検証
- `cross-protocol.integration.spec.ts`: REST・tRPC 間の `TaskUseCase` 状態共有、`x-request-id` の自動採番・伝播・不正値サニタイズ・`AsyncLocalStorage` 伝播、`BaseError` 全 12 カテゴリ＋NestJS `HttpException`（`Retry-After` および 5xx `expose: true` メンテナンス通知を含む）のプロトコル横断パリティ、および `/api`・`/trpc`・`/docs`・`/livez`・`/readyz`・`/startupz` の動的マウントパスレジストリ非干渉を検証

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
