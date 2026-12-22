# TypeScript Workspace (`typescript/`)

`pnpm` Workspaces（`catalog:` 一元管理・`minimumReleaseAge` サプライチェーン保護）と Turborepo で構成された ESM-first TypeScript ワークスペースです。

すべてのパッケージは Web 業界のデファクトスタンダード（RFC 9457 Problem Details、OpenTelemetry Logs Data Model & Semantic Conventions、W3C Trace Context、HTTP `X-Request-Id` 相関 ID 伝播、Kubernetes Liveness / Readiness / Startup Probe、OpenAPI 3.0、tRPC v11、Vite + React 18 / 19）に準拠し、6 カテゴリ命名体系・明確な責務境界（「やること・やらないこと」）・一貫した `peerDependencies` 一元化と再エクスポート禁止方針に基づいて構築されています。

## パッケージ構成と責務境界

### アプリケーション基盤ライブラリ（`packages/`）

| パッケージ                                                                                 | カテゴリ（6 層命名規則）          | やること（責務）                                                                                                                                                                                                                                                                                                                                                      | やらないこと（境界外）                                                                                                                                            |
| ------------------------------------------------------------------------------------------ | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@stardustsorcery/lib-common`](./packages/lib-common/README.md)                           | `lib-common`                      | セマンティックエラー階層（`BaseError` + 12 カテゴリ具象エラー・`expose` 公開境界・`ValidationIssue`・`Symbol.for` ブランド判定 `isBaseError`）、相関 ID（`x-request-id`）検証・採番、URL パス正規化・安全な pathname 抽出、ユニバーサル構造化ロギングコア（`createLogger`・OpenTelemetry Logs Data Model NDJSON / ローカル・Web `console` シンク）                    | HTTP ステータス番号、RFC 9457 / tRPC 応答形状、OTLP ネットワーク送信、NestJS / React / Express / `node:*` / `process.env` / `import.meta.env` への直接結合        |
| [`@stardustsorcery/nestjs-lib-common`](./packages/nestjs-lib-common/README.md)             | `{framework}-lib-common`          | 構造化ロガーの NestJS DI 統合（`LoggingModule.forRoot` / `forRootAsync`、`LOGGER_TOKEN`、`@InjectLogger()`）、`@nestjs/common` `LoggerService` ブリッジ（`NestLoggerService`、3 引数スタックからの OTel `exception.*` 復元）、Node.js 環境変数解決境界（`NODE_ENV` -> `'local' \| 'server'`、`LOG_LEVEL`）                                                            | `lib-common` の再エクスポート（`export *` 禁止）、Express / Fastify 等の HTTP アダプタ依存、Kubernetes ヘルスプローブ、`AsyncLocalStorage` 管理、REST / tRPC 整形 |
| [`@stardustsorcery/vite-react-lib-common`](./packages/vite-react-lib-common/README.md)     | `{framework}-lib-common`          | Vite 環境変数解決境界（`ViteEnvLike` / `DEV` / `PROD` / `MODE` / `VITE_LOG_LEVEL` -> `createWebLogger`）、React 18 / 19 対応 Context & Hook（`LoggerProvider`、`useLogger(bindings?)`）、`ErrorBoundary` および React 19 `createRoot` エラーハンドラ補助（`logReactError`、`createReactRootErrorHandlers`）                                                           | `lib-common` の再エクスポート（`export *` 禁止）、ルーター・データフェッチライブラリへの結合、バンドル内での `import.meta.env` 暗黙参照、OTLP ネットワーク送信    |
| [`@stardustsorcery/lib-trpc`](./packages/lib-trpc/README.md)                               | `lib-{stack}`                     | パース済み `z.output` 型を保持する tRPC v11 スタブ契約定義（`stubQuery`, `stubMutation`）、分割ハンドラ束縛（`bindHandlerMethod`, `implementRouter`）、`BaseError` -> `TRPCError` 変換、5xx 秘匿化 `createTrpcErrorFormatter` および標準エラーデータ型ガード（`StandardTrpcErrorData`, `isStandardTrpcErrorData`）                                                    | `lib-common` の再エクスポート、NestJS DI、`HttpException` 変換、Express ミドルウェアマウント、tRPC クライアント生成                                               |
| [`@stardustsorcery/nestjs-lib-trpc`](./packages/nestjs-lib-trpc/README.md)                 | `{framework}-lib-{stack}`         | NestJS DI 向け型安全 tRPC v11 クライアントラッパー（`TrpcClientModule.register` / `registerAsync`、`TRPC_CLIENT_TOKEN`、`createTrpcClientToken`、`@InjectTrpcClient()`、`createNestTrpcClient` — マルチテナント安全な既定 `batch: false` / `httpLink` と `x-request-id` 相関伝播、`extractTrpcClientErrorData`）                                                      | `lib-common` / `lib-trpc` / `@trpc/client` の再エクスポート、tRPC サーバーマウント（`nestjs-lib-appcore-trpc` の責務）、`AsyncLocalStorage` 本体管理              |
| [`@stardustsorcery/vite-react-lib-trpc`](./packages/vite-react-lib-trpc/README.md)         | `{framework}-lib-{stack}`         | Vite + React（18 / 19）向け型安全 tRPC v11 クライアントラッパー（`createWebTrpcClient` — ブラウザ向け既定 `batch: true` / `httpBatchLink` とリクエスト単位 `x-request-id` 自動採番・付与、`createTrpcClientContext` による複数サービス対応 `TrpcClientProvider` / `useTrpcClient`、`extractTrpcClientErrorData`）                                                     | `lib-common` / `lib-trpc` / `@trpc/client` の再エクスポート、TanStack Query 等の特定状態管理ライブラリへの強結合                                                  |
| [`@stardustsorcery/nestjs-lib-appcore`](./packages/nestjs-lib-appcore/README.md)           | `{framework}-lib-appcore`         | `AsyncLocalStorage` リクエスト相関コンテキスト（`RequestContextModule` + `X-Request-Id` 応答ヘッダ）、`requestId` 自動付与構造化ロガー（`AppCoreLogger`）、`@nestjs/terminus` ベースの Kubernetes `/livez`・`/readyz`・`/startupz` プローブ & `SIGTERM` ドレイン制御（`HealthModule`）、プロトコル横断 `HttpException` / `body-parser` 解析補助、統合 `AppCoreModule` | REST エラー整形（RFC 9457）、OpenAPI 生成、tRPC ルーターマウント、業務固有の認証・DB 実装                                                                         |
| [`@stardustsorcery/nestjs-lib-appcore-rest`](./packages/nestjs-lib-appcore-rest/README.md) | `{framework}-lib-appcore-{stack}` | RFC 9457 `application/problem+json` グローバル例外フィルタ（`AppCoreRestModule`, 5xx 秘匿・非 REST ルート非干渉）、Zod v4 入出力検証・未知フィールド除去・OpenAPI 3.0 一元化（`@ZodBody`, `@ZodQuery`, `@ZodParams`, `@ZodResponse`, `@ApiProblemResponse`, `setupSwagger`）                                                                                          | プロトコル非依存のヘルスプローブ・相関コンテキスト管理、コントローラごとの手動 `try/catch` 例外変換                                                               |
| [`@stardustsorcery/nestjs-lib-appcore-trpc`](./packages/nestjs-lib-appcore-trpc/README.md) | `{framework}-lib-appcore-{stack}` | `TrpcModule`（`forRoot` / `forRootAsync`）による DI ハンドラ・`TrpcContextFactory` 解決、`RequestContextService` 連携、`BaseError` + NestJS `HttpException` 自動変換、`/trpc` 専用 Express JSON エラー分離（`PARSE_ERROR` / `PAYLOAD_TOO_LARGE`）、バッチ上限保護                                                                                                     | フレームワーク非依存の契約定義ユーティリティ（`lib-trpc` の `export *` 再エクスポートは行わない）、tRPC クライアント機能（`nestjs-lib-trpc`）、REST / OpenAPI     |

### 共有ツール設定パッケージ（`packages/`）

| パッケージ                                                                 | 概要                                                                                                                                                |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@stardustsorcery/tsconfig`](./packages/tsconfig/README.md)               | `${configDir}` 対応の厳格な TypeScript 共有設定・ビルドプリセット（`base.json`, `library*.json`, `nestjs*.json`, `react*.json`, `vite-react.json`） |
| [`@stardustsorcery/eslint-config`](./packages/eslint-config/README.md)     | `typescript-eslint` 型検査付き（`strictTypeChecked` + `stylisticTypeChecked`）共有 ESLint Flat Config（`base`, `nestjs`, `react`, `vite-react`）    |
| [`@stardustsorcery/prettier-config`](./packages/prettier-config/README.md) | Google TypeScript Style Guide 準拠の共有 Prettier 設定                                                                                              |
| [`@stardustsorcery/vitest-config`](./packages/vitest-config/README.md)     | 明示的インポート標準の共有 Vitest 設定プリセット（`base`, `nestjs` — `unplugin-swc` デコレータメタデータ変換・`reflect-metadata` 自動読込）         |

### 統合検証アプリケーション（`apps/`）

| パッケージ                                                     | 概要                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@stardustsorcery/example-api`](./apps/example-api/README.md) | 共通基盤パッケージ群（`lib-common` / `lib-trpc` / `nestjs-lib-appcore` / `nestjs-lib-appcore-rest` / `nestjs-lib-appcore-trpc`）を単一の NestJS アプリ（REST `/api` + tRPC `/trpc` + Swagger `/docs` + Kubernetes `/livez`, `/readyz`, `/startupz`）へ明示統合する E2E 統合検証テストスイート |

## 6 カテゴリ命名体系と依存関係設計方針

本ワークスペースのすべてのアプリケーション基盤ライブラリは、パッケージ名から責務境界と依存可能な方向が一意に判別できる **6 カテゴリ命名体系** と、以下の **2 つの設計原則（`peerDependencies` 一元化・`export *` 再エクスポート禁止）** に厳格に従います。

### 1. 6 カテゴリ定義と許容依存方向

| カテゴリ                          | 役割・責務                                                                                                          | 許容される `@stardustsorcery/*` 参照先（すべて `peerDependencies`）                                                              | 該当パッケージ                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `lib-common`                      | フレームワーク・技術スタック・ランタイム（Browser / Edge / Node.js）非依存のゼロ依存ユニバーサル共通コア            | なし（ゼロ依存）                                                                                                                 | `@stardustsorcery/lib-common`                                                          |
| `{framework}-lib-common`          | `lib-common`（構造化ロギング・環境変数解決境界等）を特定フレームワークの DI / Context・エラーフックへ接続する薄い層 | `lib-common`                                                                                                                     | `@stardustsorcery/nestjs-lib-common`, `@stardustsorcery/vite-react-lib-common`         |
| `lib-{stack}`                     | 特定技術・プロトコルスタック（tRPC 等）におけるフレームワーク非依存の契約定義・例外変換・整形コア                   | `lib-common`                                                                                                                     | `@stardustsorcery/lib-trpc`                                                            |
| `{framework}-lib-{stack}`         | `lib-{stack}` および外部スタッククライアント等を特定フレームワークの DI / Context・相関 ID 境界へ統合するラッパー   | `lib-{stack}`, `lib-common`（および必要時のみ同一 `{framework}` の `{framework}-lib-common`）                                    | `@stardustsorcery/nestjs-lib-trpc`, `@stardustsorcery/vite-react-lib-trpc`             |
| `{framework}-lib-appcore`         | プロトコル非依存のアプリケーションランタイム基盤（`AsyncLocalStorage` 相関コンテキスト・ヘルスプローブ・ドレイン）  | `lib-common`（および必要時のみ同一 `{framework}` の `{framework}-lib-common`）                                                   | `@stardustsorcery/nestjs-lib-appcore`                                                  |
| `{framework}-lib-appcore-{stack}` | `{framework}-lib-appcore` 上へ特定プロトコルサーバー境界（REST / tRPC サーバー等）をマウント・統合するアダプタ      | `{framework}-lib-appcore`, 対応する `lib-{stack}`（存在時）, `lib-common`（および必要時のみ同一 `{framework}` の `-lib-common`） | `@stardustsorcery/nestjs-lib-appcore-rest`, `@stardustsorcery/nestjs-lib-appcore-trpc` |

- **逆方向・異種フレームワーク間依存の禁止**: `lib-*` から `{framework}-*` への依存、異なる `{framework}` 間（例: `nestjs-*` <-> `vite-react-*`）の依存、および `{framework}-lib-{stack}`（クライアント等のスタンドアロン統合）と `{framework}-lib-appcore*`（サーバーランタイム基盤）間の直接結合はすべて禁止されています。

### 2. 原則 1 — 全 `@stardustsorcery/*` ランタイムパッケージ間参照の `peerDependencies` 一元化

- **ランタイムライブラリにおける `"dependencies"` 不使用**: 9 つのアプリケーション基盤ライブラリすべてにおいて、上流の `@stardustsorcery/*` パッケージ（`lib-common`, `lib-trpc`, `nestjs-lib-appcore` 等）および外部ホストフレームワーク・ランタイム（`@nestjs/*`, `react`, `@trpc/client`, `@trpc/server`, `express`, `zod`, `rxjs`, `reflect-metadata`）への参照は **100% `peerDependencies`（ワークスペース内 `"workspace:^"`、npm 公開時は `pnpm publish` が `^x.y.z` へ自動変換）+ ローカル検証用 `devDependencies`（`"workspace:*"`）** として宣言します。ランタイムライブラリの `package.json` に `"dependencies"` フィールドは一切持ちません。
- **DI / Context / 契約型の単一インスタンス保証と利用側所有権の明示化**: NestJS DI のクラスコンストラクタ参照トークン（`RequestContextService`, `HealthStateService` 等）、React Context インスタンス、tRPC ルーター契約・エラー型、および `lib-common` のエラー階層・ロガー契約がアプリケーションプロセス全体で常に単一実体・単一バージョンへ解決されることを保証します。利用側アプリケーション（`apps/*`）は自身が使用するパッケージ群を `"dependencies"` に明示列挙してバージョン所有権を持ちます。
- **クロス realm 多重防御（Defense-in-Depth）としての `Symbol.for`**: `peerDependencies` により通常のモジュールグラフでは単一インスタンスが保証されますが、`node:vm`・Worker・`iframe` 等のクロス realm 実行境界に対する多重防御として、`BaseError` の `Symbol.for('@stardustsorcery/lib-common/BaseError')` ブランド判定（`isBaseError`）や DI トークンの `Symbol.for(...)` は継続して採用しています。
- **開発ツール共有設定プリセットのみの例外**: `@stardustsorcery/eslint-config` および `@stardustsorcery/vitest-config` のような `devDependencies` 専用設定プリセットパッケージのみ、利用側で多数の内部プラグイン（`typescript-eslint`, `eslint-plugin-react-hooks`, `unplugin-swc` 等）を個別管理するボイラープレートを排除するため内部プラグインを `"dependencies"` に保持します（CLI 本体である `eslint`, `typescript`, `prettier`, `vitest` は `peerDependencies`）。

### 3. 原則 2 — 上流 `lib-*` パッケージの `export *` 再エクスポート禁止

- **パッケージ単位の単一公開窓口（No Facade Re-export）**: 下流アダプタパッケージ（`nestjs-lib-common`, `vite-react-lib-common`, `nestjs-lib-trpc`, `vite-react-lib-trpc`, `nestjs-lib-appcore*`）から上流の `@stardustsorcery/lib-common`・`@stardustsorcery/lib-trpc` や外部ライブラリ（`@trpc/client` 等）を `export *` で再エクスポートすることを禁止しています。
- 各パッケージは **自身の責務に属するシンボル・型のみ** をエクスポートし、利用側アプリケーションは機能の本来の所有パッケージ（例: `BaseError` や `resolveRequestId`、`createLogger` は `@stardustsorcery/lib-common`、NestJS DI ロギングは `@stardustsorcery/nestjs-lib-common`、tRPC 契約定義は `@stardustsorcery/lib-trpc`）から直接 import します。これにより import 元の曖昧さや下流パッケージへの不要な API 表面積露出・破壊的変更の波及を防ぎます。
- **公開済み `1.0.0` パッケージにおける SemVer 互換の限定的な名前付きエクスポート**: 既に `1.0.0` として公開済みの `nestjs-lib-appcore*` 3 パッケージが自身の公開シグネチャと直結して明示エクスポートしている最小限の補助型・関数（`nestjs-lib-appcore` の `RequestContext` 型および相関 ID 補助関数群、`nestjs-lib-appcore-rest` の `type ValidationIssue`、`nestjs-lib-appcore-trpc` の `type StandardTrpcErrorData` / `StandardTrpcErrorShape` / `TrpcErrorMapper`）は、`1.x` 系における厳密な SemVer 後方互換性維持のため残しています（いずれも `export *` ではなく、新規コードでは所有元である `@stardustsorcery/lib-common` / `@stardustsorcery/lib-trpc` からの直接 import を正規スタイルとします）。

## パッケージ依存関係グラフ

### 1. 6 カテゴリ命名規則・許容依存方向ルール（Diagram A）

```mermaid
flowchart TD
  apps["Consumer Apps (apps/*)"]

  fwAppcoreStack["{framework}-lib-appcore-{stack}"]
  fwAppcore["{framework}-lib-appcore"]
  fwLibStack["{framework}-lib-{stack}"]
  libStack["lib-{stack}"]
  fwLibCommon["{framework}-lib-common"]
  libCommon["lib-common"]

  apps -->|"dependencies"| fwAppcoreStack
  apps -->|"dependencies"| fwAppcore
  apps -->|"dependencies"| fwLibStack
  apps -->|"dependencies"| libStack
  apps -->|"dependencies"| fwLibCommon
  apps -->|"dependencies"| libCommon

  fwAppcoreStack -.->|"peerDependencies"| fwAppcore
  fwAppcoreStack -.->|"peerDependencies"| libStack
  fwAppcoreStack -.->|"peerDependencies"| libCommon
  fwAppcoreStack -.->|"peerDependencies (optional, same framework)"| fwLibCommon

  fwAppcore -.->|"peerDependencies"| libCommon
  fwAppcore -.->|"peerDependencies (optional, same framework)"| fwLibCommon

  fwLibStack -.->|"peerDependencies"| libStack
  fwLibStack -.->|"peerDependencies"| libCommon
  fwLibStack -.->|"peerDependencies (optional, same framework)"| fwLibCommon

  libStack -.->|"peerDependencies"| libCommon
  fwLibCommon -.->|"peerDependencies"| libCommon
```

### 2. 具象 `@stardustsorcery/*` パッケージ依存関係グラフ（Diagram B）

```mermaid
flowchart TD
  subgraph sgApps["Consumer Apps (apps/*)"]
    exampleApi["@stardustsorcery/example-api (apps/example-api)"]
    nestClientApp["NestJS Service / BFF App (利用例)"]
    webApp["Vite + React App (利用例)"]
  end

  subgraph sgFwAppcoreStack["{framework}-lib-appcore-{stack}"]
    appcoreRest["@stardustsorcery/nestjs-lib-appcore-rest"]
    appcoreTrpc["@stardustsorcery/nestjs-lib-appcore-trpc"]
  end

  subgraph sgFwAppcore["{framework}-lib-appcore"]
    appcore["@stardustsorcery/nestjs-lib-appcore"]
  end

  subgraph sgFwLibStack["{framework}-lib-{stack}"]
    nestjsTrpc["@stardustsorcery/nestjs-lib-trpc"]
    viteReactTrpc["@stardustsorcery/vite-react-lib-trpc"]
  end

  subgraph sgLibStack["lib-{stack}"]
    libTrpc["@stardustsorcery/lib-trpc"]
  end

  subgraph sgFwLibCommon["{framework}-lib-common"]
    nestjsCommon["@stardustsorcery/nestjs-lib-common"]
    viteReactCommon["@stardustsorcery/vite-react-lib-common"]
  end

  subgraph sgLibCommon["lib-common"]
    libCommon["@stardustsorcery/lib-common"]
  end

  exampleApi -->|"dependencies"| appcoreRest
  exampleApi -->|"dependencies"| appcoreTrpc
  exampleApi -->|"dependencies"| appcore
  exampleApi -->|"dependencies"| libTrpc
  exampleApi -->|"dependencies"| libCommon

  nestClientApp -->|"dependencies"| nestjsCommon
  nestClientApp -->|"dependencies"| nestjsTrpc
  nestClientApp -->|"dependencies"| appcore
  nestClientApp -->|"dependencies"| libTrpc
  nestClientApp -->|"dependencies"| libCommon

  webApp -->|"dependencies"| viteReactCommon
  webApp -->|"dependencies"| viteReactTrpc
  webApp -->|"dependencies"| libTrpc
  webApp -->|"dependencies"| libCommon

  appcoreRest -.->|"peerDependencies"| appcore
  appcoreRest -.->|"peerDependencies"| libCommon

  appcoreTrpc -.->|"peerDependencies"| appcore
  appcoreTrpc -.->|"peerDependencies"| libTrpc
  appcoreTrpc -.->|"peerDependencies"| libCommon

  appcore -.->|"peerDependencies"| libCommon

  nestjsTrpc -.->|"peerDependencies"| libTrpc
  nestjsTrpc -.->|"peerDependencies"| libCommon

  viteReactTrpc -.->|"peerDependencies"| libTrpc
  viteReactTrpc -.->|"peerDependencies"| libCommon

  libTrpc -.->|"peerDependencies"| libCommon

  nestjsCommon -.->|"peerDependencies"| libCommon
  viteReactCommon -.->|"peerDependencies"| libCommon
```

- **実線（`-->` `dependencies`）**: 利用側アプリケーション（`apps/*`）が実際に使用する `@stardustsorcery/*` 各パッケージを明示所有する依存関係。
- **破線（`-.->` `peerDependencies`）**: `@stardustsorcery/*` ランタイムライブラリ間のすべての参照関係（外部ホストフレームワーク `@nestjs/*`, `react`, `@trpc/client`, `@trpc/server`, `express`, `zod`, `rxjs`, `reflect-metadata` も同様に `peerDependencies` として解決されます。`export *` による上流パッケージの再エクスポートは存在しません）。
- **共有ツール設定パッケージ**: `@stardustsorcery/tsconfig`, `@stardustsorcery/prettier-config`, `@stardustsorcery/eslint-config`, `@stardustsorcery/vitest-config` は上記すべてのパッケージ・アプリの `devDependencies` から共通利用されます。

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
```

## リリースフロー

パッケージのバージョニング（`release-please`）および GitHub Actions OIDC Trusted Publishing（npm 48 時間初回検証ルールを含む）の手順については、[ルート `README.md` のリリースフロー](../README.md#リリースフロー)を参照してください。
