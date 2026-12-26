# TypeScript Workspace (`typescript/`)

`pnpm` Workspaces（`catalog:` 一元管理・`minimumReleaseAge` サプライチェーン保護）と Turborepo で構成された ESM-first TypeScript ワークスペースです。

すべてのパッケージは Web 業界のデファクトスタンダード（RFC 9457 Problem Details、OpenTelemetry Logs Data Model & Semantic Conventions、W3C Trace Context、HTTP `X-Request-Id` 相関 ID 伝播、Kubernetes Liveness / Readiness / Startup Probe、OpenAPI 3.0、tRPC v11、Standard Schema v1、Vite + React 18 / 19）に準拠し、**Clean Architecture 準拠の 5 カテゴリ（4 レイヤー）命名体系**・明確な責務境界（「やること・やらないこと」）・一貫した `peerDependencies` 一元化と `export *` 再エクスポート禁止方針に基づいて構築されています。

## パッケージ構成と責務境界

### アプリケーション基盤ライブラリ（`packages/` — 9 パッケージ）

| パッケージ                                                                               | カテゴリ（4 レイヤー / 5 カテゴリ） | やること（責務）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | やらないこと（境界外）                                                                                                                                                                                                                                                                            |
| ---------------------------------------------------------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@stardustsorcery/lib-common`](./packages/lib-common/README.md)                         | **L1** `lib-common`                 | セマンティックエラー階層（`BaseError` + 12 カテゴリ具象エラー・`expose` 公開境界・`ValidationIssue`・`Symbol.for` ブランド判定 `isBaseError`）、相関 ID（`x-request-id`）検証・採番、W3C `traceparent` パース（`parseW3cTraceparent`）、URL パス正規化・静的マウントパス検証（`normalizeUrlPath`, `resolveStaticUrlPath`）、ユニバーサル構造化ロギングコア（`createLogger`・OTel NDJSON / `console`）                                                                                                                                                                                                                                                                | HTTP ステータス番号、RFC 9457 / tRPC 応答形状、OTLP ネットワーク送信、NestJS / React / Express / `node:*` / `process.env` / `import.meta.env` への直接結合                                                                                                                                        |
| [`@stardustsorcery/nestjs-lib-common`](./packages/nestjs-lib-common/README.md)           | **L2** `{framework}-lib-common`     | トランスポート非依存の `AsyncLocalStorage<RequestContext>` 相関コンテキスト（`RequestContextService`, `getRequestContext`, `getRequestId`, `runWithRequestContext`）、構造化ロガーの NestJS DI 統合（`LoggingModule`, `LOGGER_TOKEN`, `@InjectLogger()`, `serviceName`, `requestId` & W3C `trace` 自動バインド）、`NestLoggerService` ブリッジ、Node.js 環境変数解決境界（`NODE_ENV`, `LOG_LEVEL`）                                                                                                                                                                                                                                                                  | `lib-common` の再エクスポート（`export *` 禁止）、`@nestjs/core`・Express / Fastify 等の HTTP アダプタ依存、Kubernetes ヘルスプローブ、REST / tRPC 整形                                                                                                                                           |
| [`@stardustsorcery/vite-react-lib-common`](./packages/vite-react-lib-common/README.md)   | **L2** `{framework}-lib-common`     | Vite 環境変数解決境界（`ViteEnvLike` / `DEV` / `PROD` / `MODE` / `VITE_LOG_LEVEL` -> `createWebLogger`）、React 18 / 19 対応 Context & Hook（`LoggerProvider`、`useLogger(bindings?)`）、`ErrorBoundary` および React 19 `createRoot` エラーハンドラ補助（`logReactError`、`createReactRootErrorHandlers`）                                                                                                                                                                                                                                                                                                                                                          | `lib-common` の再エクスポート（`export *` 禁止）、ルーター・データフェッチライブラリへの結合、バンドル内での `import.meta.env` 暗黙参照、OTLP ネットワーク送信                                                                                                                                    |
| [`@stardustsorcery/lib-trpc`](./packages/lib-trpc/README.md)                             | **L3a** `lib-{stack}`               | 型注釈不要のポータブル tRPC v11 スタブ契約定義（`createContractTrpc`, `stubQuery`, `stubMutation`）、分割ハンドラ束縛（`bindHandlerMethod`, `implementRouter`）、`BaseError` -> `TRPCError` 変換、5xx 秘匿化 `createTrpcErrorFormatter`、標準エラーデータ型ガード（`isStandardTrpcErrorData`）、`@trpc/client` 非依存の URL / バッチ / 相関ヘッダ共通ヘルパー（`validateTrpcClientUrl` 等）                                                                                                                                                                                                                                                                          | `lib-common` の再エクスポート、NestJS / React DI、`HttpException` 変換、Express ミドルウェアマウント、`@trpc/client` ランタイム依存                                                                                                                                                               |
| [`@stardustsorcery/nestjs-lib-trpc`](./packages/nestjs-lib-trpc/README.md)               | **L3b** `{framework}-lib-{stack}`   | サブパス分離された NestJS 向け tRPC v11 クライアント（`./client`: `TrpcClientModule`, `createNestTrpcClient` — 既定 `batch: false` / `getRequestId` 自動相関伝播、`@InjectTrpcClient()`, `extractTrpcClientErrorData`）およびサーバーアダプタ（`./server`: `TrpcModule`, `BaseError` + `HttpException` 変換、OTel `LOGGER_TOKEN` 5xx ログ、`/trpc` JSON エラー分離、Express マウントパス登録）                                                                                                                                                                                                                                                                       | ルート `.` バレル（`./client` / `./server` のみ公開）、`nestjs-lib-appcore` への依存、`lib-common` / `lib-trpc` の再エクスポート、REST / OpenAPI                                                                                                                                                  |
| [`@stardustsorcery/nestjs-lib-rest`](./packages/nestjs-lib-rest/README.md)               | **L3b** `{framework}-lib-{stack}`   | RFC 9457 `application/problem+json` グローバル例外フィルタ（`RestModule`, `ProblemDetailsExceptionFilter` — `host.getType() !== 'http'` 多重スタック保護、Express マウントパスレジストリ動的除外、OTel `LOGGER_TOKEN` 5xx ログ、5xx 秘匿）、Zod v4 入出力検証・未知フィールド除去・OpenAPI 3.0 一元化（`@ZodBody`, `@ZodQuery`, `@ZodParams`, `@ZodResponse`, `@ApiProblemResponse`, `setupSwagger`）                                                                                                                                                                                                                                                                | `nestjs-lib-appcore` への依存、プロトコル非依存のヘルスプローブ・ライフサイクル管理、コントローラごとの手動 `try/catch` 例外変換                                                                                                                                                                  |
| [`@stardustsorcery/vite-react-lib-trpc`](./packages/vite-react-lib-trpc/README.md)       | **L3b** `{framework}-lib-{stack}`   | Vite + React（18 / 19）向け型安全 tRPC v11 クライアントラッパー（`createWebTrpcClient` — ブラウザ向け既定 `batch: true` / `httpBatchLink` とリクエスト単位 `x-request-id` 自動採番・付与、`createTrpcClientContext` による複数サービス対応 `TrpcClientProvider` / `useTrpcClient`、`extractTrpcClientErrorData`）                                                                                                                                                                                                                                                                                                                                                    | `lib-common` / `lib-trpc` / `@trpc/client` の再エクスポート、TanStack Query 等の特定状態管理ライブラリへの強結合                                                                                                                                                                                  |
| [`@stardustsorcery/nestjs-lib-appcore`](./packages/nestjs-lib-appcore/README.md)         | **L4** `{framework}-lib-appcore`    | App 層（コンポジションルート）専用統合カーネル：`AppCoreModule`（`LoggingModule` + HTTP `X-Request-Id` & `traceparent` 入口 `RequestContextModule` + Kubernetes `/livez`・`/readyz`・`/startupz` & `SIGTERM` ドレイン `HealthModule`）、プログラマティック終了 `AppLifecycleService.requestShutdown()`、統一起動ランナー（`startNestApp`, `createNestApp`, `configureNestApp` — `{ http: false }` 対応）、および `./testing`（`createNestTestApp`）                                                                                                                                                                                                                  | `usecase` / `infra` / `presentation` 層からの参照、独自 `ConsoleLogger` サブクラス（ロギングは `nestjs-lib-common` に一元化）、REST / tRPC プロトコル固有実装                                                                                                                                     |
| [`@stardustsorcery/vite-react-lib-appcore`](./packages/vite-react-lib-appcore/README.md) | **L4** `{framework}-lib-appcore`    | App 層（`src/main.tsx`・コンポジションルート）専用統合カーネル：統一起動ランナー（`startWebApp`, `mountWebApp` — `#root` 解決、`createWebLogger` 生成、React 19 `createRoot` エラーフック、未捕捉 `window` `error` / `unhandledrejection` 構造化ログ記録と `unmount()` 解除）、コア Provider & エラー境界（`AppCoreProvider`, `AppErrorBoundary`）、Standard Schema v1 ランタイム設定境界（`loadWebRuntimeConfig` — 事前ビルド static 配置向け `url: false` ゼロ通信モードおよび静的 `/config.json` + `import.meta.env` マージ検証、同期 `resolveWebRuntimeConfig`、`createRuntimeConfigContext`）、および `./testing`（`renderWithAppCore`, `createTestWebLogger`） | `usecase` / `domain` / 汎用 UI コンポーネント層からの参照、`lib-common` / `vite-react-lib-common` の再エクスポート（`export *` 禁止）、Express / Node.js SSR による HTML `<head>` 文字列置換、NestJS / tRPC / TanStack Query / React Router / Zod への結合（任意の BFF / API バックエンドと直交） |

### 共有ツール設定パッケージ（`packages/` — 5 パッケージ）

| パッケージ                                                                 | 概要                                                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`@stardustsorcery/tsconfig`](./packages/tsconfig/README.md)               | `${configDir}` 対応の厳格な TypeScript 共有設定・ビルドプリセット（`base.json`, `library*.json`, `nestjs*.json`, `.d.ts` 出力対応 `react*.json`, `vite-react.json`, `vite-node.json`, `webworker.json`）                                                                             |
| [`@stardustsorcery/eslint-config`](./packages/eslint-config/README.md)     | `typescript-eslint` 型検査付き（`strictTypeChecked` + `stylisticTypeChecked`）共有 ESLint Flat Config（`base`, `nestjs`, `react`, `.vite/**` 除外・ルート設定ファイル Node グローバル対応 `vite-react`, `webworker`）                                                                |
| [`@stardustsorcery/prettier-config`](./packages/prettier-config/README.md) | Google TypeScript Style Guide 準拠の共有 Prettier 設定                                                                                                                                                                                                                               |
| [`@stardustsorcery/vitest-config`](./packages/vitest-config/README.md)     | 明示的インポート標準（`globals: false`）の共有 Vitest 設定プリセット（`base`, `react` / `vite-react` — `jsdom`・`@vitejs/plugin-react`・Testing Library 自動 `cleanup()` & `jest-dom/vitest` 拡張、`nestjs` — `unplugin-swc` デコレータメタデータ変換・`reflect-metadata` 自動読込） |
| [`@stardustsorcery/vite-config`](./packages/vite-config/README.md)         | Vite + React SPA 向けの共有 Vite 設定プリセット（`viteReactConfig`, `defineViteReactConfig` — `@vitejs/plugin-react`・`envPrefix: ['VITE_']`・`es2023` `dist/` 出力・起動時 fail-fast 検証付き `devProxy`）                                                                          |

### 統合検証アプリケーション（`apps/`）

| パッケージ                                                     | 概要                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@stardustsorcery/example-api`](./apps/example-api/README.md) | Clean Architecture 各層（`usecase` / `presentation/rest` / `presentation/trpc` / `app`）に共通基盤パッケージ群（`lib-common` / `nestjs-lib-common` / `lib-trpc` / `nestjs-lib-rest` / `nestjs-lib-trpc` / `nestjs-lib-appcore`）を明示統合し、`createNestTestApp` で検証する E2E 統合検証テストスイート                                                                                                                                                                 |
| [`@stardustsorcery/example-web`](./apps/example-web/README.md) | 1 行 `tsconfig.json` と 4 行 ESM 設定プリセット（`eslint-config` / `vite-config` / `vitest-config`）のもと、Vite + React 19 コンポジションルートに共通基盤パッケージ群（`lib-common` / `vite-react-lib-common` / `lib-trpc` / `vite-react-lib-trpc` / `vite-react-lib-appcore`）を明示統合し、`startWebApp`・Standard Schema v1 ランタイム設定検証・`renderWithAppCore` による DOM 結合テストおよび `vite build` 静的バンドル出力を検証するフロントエンド統合検証アプリ |

## Clean Architecture レイヤー対応と 5 カテゴリ（4 レイヤー）設計方針

本ワークスペースのアプリケーション基盤ライブラリは、利用側アプリケーションの **Clean Architecture 各層が自身の外側の層（HTTP アダプタや App コンポジションルート）に一切汚染されない** よう、**4 レイヤー / 5 カテゴリ命名体系** と **2 つの設計原則（`peerDependencies` 一元化・`export *` 再エクスポート完全禁止）** に厳格に従います。

### 1. 利用側 Clean Architecture レイヤーと import 可能パッケージ対応表

| アプリケーション層                                                     | 許可される `@stardustsorcery/*` パッケージ                                                                                                                                      | 保証されるアーキテクチャ境界                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`domain`**（エンティティ・ドメイン規則）                             | `@stardustsorcery/lib-common`                                                                                                                                                   | ゼロ依存・純粋 TypeScript（Node.js / NestJS / React / HTTP / プロトコル非依存）                                                                                                                                                                                                          |
| **`contract`**（共有 API 契約パッケージ）                              | `@stardustsorcery/lib-common`, `@stardustsorcery/lib-trpc`                                                                                                                      | NestJS・React・`@trpc/client`・Express 非依存（バックエンド・フロントエンド双方から安全に共有可能）                                                                                                                                                                                      |
| **`usecase`**（アプリケーションユースケース）                          | `@stardustsorcery/lib-common`, `@stardustsorcery/nestjs-lib-common`                                                                                                             | `@InjectLogger()` と `RequestContextService` を DI 利用可能。**`@nestjs/core`・Express・HTTP・`appcore` への依存ゼロ**                                                                                                                                                                   |
| **`infra`**（DB / 外部 API Client / Queue）                            | `lib-common`, `nestjs-lib-common`, `nestjs-lib-trpc/client`（外部 tRPC 呼び出し時）                                                                                             | 相関 `x-request-id` を自動伝播しつつ、**サーバー起動基盤（`nestjs-lib-appcore`）やサーバーアダプタ（`nestjs-lib-trpc/server`）へ一切依存しない**                                                                                                                                         |
| **`presentation`**（Inbound Controllers / Web UI）                     | REST: `nestjs-lib-rest` / tRPC: `lib-trpc` + `nestjs-lib-trpc/server` / Web UI: `vite-react-lib-common`（tRPC 利用時は `+ vite-react-lib-trpc`）                                | 各プロトコル・UI スタックは互いに独立し、**`nestjs-lib-appcore` / `vite-react-lib-appcore` に一切依存しない**（REST + tRPC + Kafka 等を単一プロセスで安全に共存可能）                                                                                                                    |
| **`app`**（Composition Root / `main.ts`・`main.tsx` / 結合・E2E Test） | Backend: `@stardustsorcery/nestjs-lib-appcore`（`.`, `./testing`） / Web: `@stardustsorcery/vite-react-lib-appcore`（`.`, `./testing`） + アプリが採用する各 `stack` パッケージ | Backend は `AppCoreModule` と `startNestApp` / `createNestApp`（`{ http: false }` ヘッドレスワーカー／ジョブモード対応）/ `createNestTestApp`、Web は `AppCoreProvider` と `startWebApp` / `mountWebApp` / `loadWebRuntimeConfig` / `renderWithAppCore` が全要素を配線・起動する唯一の層 |

### 2. 5 カテゴリ（4 レイヤー）定義と許容依存方向

| レイヤー / カテゴリ               | 役割・責務                                                                                                                                         | 許容される `@stardustsorcery/*` 参照先（すべて `peerDependencies`） | 該当パッケージ                                                                                                                           |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **L1** `lib-common`               | フレームワーク・技術スタック・ランタイム（Browser / Edge / Node.js）非依存のゼロ依存ユニバーサル共通コア                                           | なし（ゼロ依存）                                                    | `@stardustsorcery/lib-common`                                                                                                            |
| **L2** `{framework}-lib-common`   | `lib-common`（構造化ロギング・相関コンテキスト器・環境変数解決境界）を特定フレームワークの DI / Context へ接続する純粋共通層                       | `lib-common`                                                        | `@stardustsorcery/nestjs-lib-common`, `@stardustsorcery/vite-react-lib-common`                                                           |
| **L3a** `lib-{stack}`             | 特定技術・プロトコルスタック（tRPC 等）におけるフレームワーク非依存の契約定義・例外変換・クライアント共通コア                                      | `lib-common`                                                        | `@stardustsorcery/lib-trpc`                                                                                                              |
| **L3b** `{framework}-lib-{stack}` | 特定スタックの Client（`infra` 層）または Server（`presentation` 層）を特定フレームワークへ統合するアダプタ                                        | `lib-{stack}`（存在時）, `{framework}-lib-common`, `lib-common`     | `@stardustsorcery/nestjs-lib-trpc`（`./client`, `./server`）, `@stardustsorcery/nestjs-lib-rest`, `@stardustsorcery/vite-react-lib-trpc` |
| **L4** `{framework}-lib-appcore`  | App 層（コンポジションルート）専用の統合ランタイムカーネル（統一起動・エラー／相関境界・ランタイム設定検証・ヘルスプローブ／ライフサイクル・Test） | `{framework}-lib-common`, `lib-common`                              | `@stardustsorcery/nestjs-lib-appcore`（`.`, `./testing`）, `@stardustsorcery/vite-react-lib-appcore`（`.`, `./testing`）                 |

- **`stack` と `appcore` の完全直交（依存禁止）**: L3b `{framework}-lib-{stack}` と L4 `{framework}-lib-appcore` の間にはいかなる方向の依存も存在しません。NestJS 側では L2 `nestjs-lib-common`（`LOGGER_TOKEN`・`RequestContextService`）および Express インスタンス上の `Symbol.for('@stardustsorcery/nestjs-express-mounts')` を介して、Vite + React 側では L2 `vite-react-lib-common`（`LoggerProvider`・`useLogger`）を介して疎結合に協調します。
- **逆方向・異種フレームワーク間依存の禁止**: `lib-*` から `{framework}-*` への依存、および異なる `{framework}` 間（`nestjs-*` <-> `vite-react-*`）の依存はすべて禁止されています。

### 3. 原則 1 — 全 `@stardustsorcery/*` ランタイムパッケージ間参照の `peerDependencies` 一元化とサブパス境界

- **ランタイムライブラリにおける `"dependencies"` 不使用**: 9 つのアプリケーション基盤ライブラリすべてにおいて、上流の `@stardustsorcery/*` パッケージおよび外部ホストフレームワーク・ランタイム（`@nestjs/*`, `react`, `react-dom`, `@testing-library/react`, `@trpc/client`, `@trpc/server`, `express`, `zod`, `rxjs`, `reflect-metadata`）への参照は **100% `peerDependencies`（ワークスペース内 `"workspace:^"`、npm 公開時は `pnpm publish` が `^x.y.z` へ自動変換）+ ローカル検証用 `devDependencies`（`"workspace:*"`）** として宣言します。ランタイムライブラリの `package.json` に `"dependencies"` フィールドは一切持ちません。
- **サブパスエクスポートと `peerDependenciesMeta` による本番コンテナ・バンドル最小化**:
  - `@stardustsorcery/nestjs-lib-trpc` はルート `.` バレルを持たず `./client` と `./server` を明示分離し、`@trpc/client`・`@nestjs/core`・`express` を `optional: true` とすることで、純粋サーバーコンテナに `@trpc/client` を、クライアント専用ワーカーに `express` を強制しません。
  - `@stardustsorcery/nestjs-lib-appcore` は本番ランタイム `.` とテストハーネス `./testing` を分離し、`@nestjs/testing` と `express`（`{ http: false }` ヘッドレスワーカー時不要）を `optional: true` としています。
  - `@stardustsorcery/vite-react-lib-appcore` は本番ランタイム `.` とテストハーネス `./testing` を分離し、`./testing` 専用の `@testing-library/react` を `peerDependenciesMeta` の `optional: true` とすることで、本番フロントエンド依存ツリーへテストライブラリを強制しません。
- **クロス realm 多重防御（Defense-in-Depth）としての `Symbol.for`**: `BaseError` の `Symbol.for('@stardustsorcery/lib-common/BaseError')` ブランド判定（`isBaseError`）、DI トークン（`LOGGER_TOKEN`, `TRPC_CLIENT_TOKEN` 等）、および Express マウントパスレジストリ（`Symbol.for('@stardustsorcery/nestjs-express-mounts')`）に `Symbol.for(...)` を採用しています。
- **開発ツール共有設定プリセットのみの例外**: `@stardustsorcery/eslint-config`・`@stardustsorcery/vitest-config`・`@stardustsorcery/vite-config` のような `devDependencies` 専用設定プリセットパッケージのみ、内部プラグイン（`@vitejs/plugin-react`, `unplugin-swc` 等）を `"dependencies"` に保持します（CLI 本体である `eslint`, `typescript`, `prettier`, `vitest`, `vite` は `peerDependencies`）。

### 4. 原則 2 — `export *` 再エクスポートの完全禁止

- **全パッケージ・全内部バレルにおける明示的 Named Export**: すべてのパッケージ（`src/**/index.ts` およびビルド成果物 `dist/**/*.d.ts`）において `export *` を完全に禁止し、明示的な名前付きエクスポート（`export { ... } from './....js'`）のみを使用します。
- **単一所有権（Single Source of Truth）**: 下流パッケージから上流の `@stardustsorcery/lib-common`・`@stardustsorcery/lib-trpc` や外部ライブラリのシンボルを再エクスポートしません。利用側アプリケーションは機能の本来の所有パッケージから直接 import します。

### 5. Vite + React フロントエンドの事前ビルド static 配置モデルとバックエンド非依存性

- **事前ビルド static 配置ファースト（Node.js / Express サーバー同梱不要）**: Vite + React アプリの本番成果物は `vite build` が出力する純粋な静的アセット（`dist/`）のみとし、環境変数 HTML 注入やローカルリバースプロキシのためだけにアプリケーション固有の Node.js / Express サーバーを同梱しません。CDN・オブジェクトストレージ（Firebase Hosting、Cloud Storage + Cloud CDN、S3 + CloudFront、Cloudflare Pages 等）や軽量静的配信コンテナ（`nginx-unprivileged` / `caddy` 等）への直接 static 配置を両立します：
  - **環境別事前ビルド static 配置**: `loadWebRuntimeConfig({ ..., url: false })`（または同期 `resolveWebRuntimeConfig`）により、追加ネットワーク通信ゼロでビルド時 `import.meta.env.VITE_*` を Standard Schema v1 で検証して起動します。
  - **単一ビルド成果物の複数環境 static 配置**: 静的ホスティングや静的コンテナ（ConfigMap マウント等）上に環境別の静的 `/config.json` を並置し、起動時に `cache: 'no-store'` で取得して `import.meta.env` とマージ検証します（`required: false` 既定により、`/config.json` 未配置時や SPA `index.html` フォールバック応答時は `import.meta.env` へ自動フォールバック）。
- **バックエンド（BFF / API）のフレームワーク・言語完全非依存**: フロントエンド基盤列（`vite-config`、L1 `lib-common`、L2 `vite-react-lib-common`、L4 `vite-react-lib-appcore`）は **NestJS にも tRPC にも一切依存しません**。接続先の BFF / API が **Go・Rust・Python・Hono・NestJS・API Gateway** 等いずれの言語・フレームワークであっても、標準 HTTP ヘッダ（`x-request-id`、W3C `traceparent`）およびローカル開発時の `defineViteReactConfig({ devProxy })` を介して透過的に連携できます（TypeScript tRPC バックエンドと接続する場合のみ L3b `vite-react-lib-trpc` を直交選択します）。

## パッケージ依存関係グラフ

### 1. 5 カテゴリ（4 レイヤー）許容依存方向ルール（Diagram A）

```mermaid
flowchart TD
  apps["Consumer App Composition Root (app layer)"]

  fwAppcore["L4: {framework}-lib-appcore (. / ./testing)"]
  fwLibStack["L3b: {framework}-lib-{stack} (presentation / infra)"]
  libStack["L3a: lib-{stack} (contract)"]
  fwLibCommon["L2: {framework}-lib-common (usecase / infra)"]
  libCommon["L1: lib-common (domain / universal)"]

  apps -->|"dependencies"| fwAppcore
  apps -->|"dependencies"| fwLibStack
  apps -->|"dependencies"| libStack
  apps -->|"dependencies"| fwLibCommon
  apps -->|"dependencies"| libCommon

  fwAppcore -.->|"peerDependencies"| fwLibCommon
  fwAppcore -.->|"peerDependencies"| libCommon

  fwLibStack -.->|"peerDependencies"| libStack
  fwLibStack -.->|"peerDependencies"| fwLibCommon
  fwLibStack -.->|"peerDependencies"| libCommon

  libStack -.->|"peerDependencies"| libCommon
  fwLibCommon -.->|"peerDependencies"| libCommon
```

### 2. 具象 `@stardustsorcery/*` パッケージ依存関係グラフ（Diagram B）

```mermaid
flowchart TD
  subgraph sgApps["Consumer Apps (apps/*)"]
    exampleApi["@stardustsorcery/example-api (REST + tRPC + Health)"]
    headlessWorker["Headless Worker / Batch Job ({ http: false } 利用例)"]
    exampleWeb["@stardustsorcery/example-web (Vite + React 19)"]
  end

  subgraph sgL4["L4: {framework}-lib-appcore"]
    appcore["@stardustsorcery/nestjs-lib-appcore (. / ./testing)"]
    webAppcore["@stardustsorcery/vite-react-lib-appcore (. / ./testing)"]
  end

  subgraph sgL3b["L3b: {framework}-lib-{stack}"]
    nestjsRest["@stardustsorcery/nestjs-lib-rest"]
    nestjsTrpc["@stardustsorcery/nestjs-lib-trpc (./client / ./server)"]
    viteReactTrpc["@stardustsorcery/vite-react-lib-trpc"]
  end

  subgraph sgL3a["L3a: lib-{stack}"]
    libTrpc["@stardustsorcery/lib-trpc"]
  end

  subgraph sgL2["L2: {framework}-lib-common"]
    nestjsCommon["@stardustsorcery/nestjs-lib-common"]
    viteReactCommon["@stardustsorcery/vite-react-lib-common"]
  end

  subgraph sgL1["L1: lib-common"]
    libCommon["@stardustsorcery/lib-common"]
  end

  exampleApi -->|"dependencies"| appcore
  exampleApi -->|"dependencies"| nestjsRest
  exampleApi -->|"dependencies"| nestjsTrpc
  exampleApi -->|"dependencies"| libTrpc
  exampleApi -->|"dependencies"| nestjsCommon
  exampleApi -->|"dependencies"| libCommon

  headlessWorker -->|"dependencies"| appcore
  headlessWorker -->|"dependencies"| nestjsTrpc
  headlessWorker -->|"dependencies"| nestjsCommon
  headlessWorker -->|"dependencies"| libCommon

  exampleWeb -->|"dependencies"| webAppcore
  exampleWeb -->|"dependencies"| viteReactTrpc
  exampleWeb -->|"dependencies"| libTrpc
  exampleWeb -->|"dependencies"| viteReactCommon
  exampleWeb -->|"dependencies"| libCommon

  appcore -.->|"peerDependencies"| nestjsCommon
  appcore -.->|"peerDependencies"| libCommon

  webAppcore -.->|"peerDependencies"| viteReactCommon
  webAppcore -.->|"peerDependencies"| libCommon

  nestjsRest -.->|"peerDependencies"| nestjsCommon
  nestjsRest -.->|"peerDependencies"| libCommon

  nestjsTrpc -.->|"peerDependencies"| libTrpc
  nestjsTrpc -.->|"peerDependencies"| nestjsCommon
  nestjsTrpc -.->|"peerDependencies"| libCommon

  viteReactTrpc -.->|"peerDependencies"| libTrpc
  viteReactTrpc -.->|"peerDependencies"| libCommon

  libTrpc -.->|"peerDependencies"| libCommon
  nestjsCommon -.->|"peerDependencies"| libCommon
  viteReactCommon -.->|"peerDependencies"| libCommon
```

- **実線（`-->` `dependencies`）**: 利用側アプリケーション（`apps/*`）が実際に使用する `@stardustsorcery/*` 各パッケージを明示所有する依存関係。
- **破線（`-.->` `peerDependencies`）**: `@stardustsorcery/*` ランタイムライブラリ間のすべての参照関係（外部ホストフレームワーク `@nestjs/*`, `react`, `react-dom`, `@testing-library/react`, `@trpc/client`, `@trpc/server`, `express`, `zod`, `rxjs`, `reflect-metadata` も同様に `peerDependencies` として解決されます。`export *` による再エクスポートは存在しません）。
- **共有ツール設定パッケージ**: `@stardustsorcery/tsconfig`, `@stardustsorcery/prettier-config`, `@stardustsorcery/eslint-config`, `@stardustsorcery/vitest-config`, `@stardustsorcery/vite-config` は上記すべてのパッケージ・アプリの `devDependencies` から共通利用されます。

## 開発環境セットアップ

リポジトリルートの [`../.tool-versions`](../.tool-versions) に記載されたツールチェーン（Node.js・pnpm・Lefthook）を使用します。

```bash
cd typescript
pnpm install
```

## 検証・ビルドコマンド

`typescript/` ディレクトリから Turborepo 経由で全パッケージ・検証アプリを一括実行できます：

```bash
cd typescript

# コードフォーマット検査 / 自動整形（リポジトリルートの設定・全 README.md を含む）
pnpm format:check
pnpm format

# ESLint 静的解析（strictTypeChecked + stylisticTypeChecked）
pnpm lint

# TypeScript 型検査（テストコードを含む）
pnpm typecheck

# 本番ビルド（各パッケージの dist/ 出力）
pnpm build

# 全単体テスト・E2E 統合テスト実行
pnpm test

# ビルド成果物のクリーンアップ
pnpm clean

# 特定パッケージ／アプリの個別テスト実行例
pnpm --filter @stardustsorcery/example-api test
pnpm --filter @stardustsorcery/example-web test
```

## リリースフロー

パッケージのバージョニング（`release-please`）および GitHub Actions OIDC Trusted Publishing（npm 48 時間初回検証ルールを含む）の手順については、[ルート `README.md` のリリースフロー](../README.md#リリースフロー)を参照してください。
