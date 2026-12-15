# `development-utilities`

業務ドメインに一切依存しない、Web エンジニアリング汎用基盤パッケージ群と統合検証アプリケーションを管理するモノレポです。すべてのパッケージは Web 業界のデファクトスタンダード（RFC 9457 Problem Details、Kubernetes Liveness / Readiness / Startup Probe、HTTP 相関 ID 伝播、OpenAPI 3.0、tRPC v11、ESM-first TypeScript）に準拠し、明確な責務境界（「やること・やらないこと」）に基づいて設計されています。

## パッケージ構成と責務境界

### アプリケーション基盤ライブラリ（`typescript/packages/`）

| パッケージ                                                                                            | レイヤー / 実行環境                                                       | やること（責務）                                                                                                                                                                                                                                                                                                                                                      | やらないこと（境界外）                                                                                   |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| [`@stardustsorcery/lib-common`](./typescript/packages/lib-common/README.md)                           | ゼロ依存・全ランタイム共通（Browser / Edge / Node.js / Domain / UseCase） | セマンティックエラー階層（`BaseError` + 12 カテゴリ具象エラー・`expose` 公開境界・`ValidationIssue`）、相関 ID（`x-request-id`）検証・採番、URL パス正規化・安全な pathname 抽出                                                                                                                                                                                      | HTTP ステータス番号、HTTP フレーミングエラー、RFC 9457 / tRPC 応答形状、NestJS / Express / `node:*` 依存 |
| [`@stardustsorcery/lib-trpc`](./typescript/packages/lib-trpc/README.md)                               | フレームワーク非依存 tRPC v11                                             | パース済み `z.output` 型を保持するスタブ契約定義（`stubQuery`, `stubMutation`）、分割ハンドラ束縛（`bindHandlerMethod`, `implementRouter`）、`BaseError` -> `TRPCError` 変換、5xx 秘匿化 `createTrpcErrorFormatter`                                                                                                                                                   | NestJS DI、`HttpException` 変換、Express ミドルウェアマウント                                            |
| [`@stardustsorcery/nestjs-lib-appcore`](./typescript/packages/nestjs-lib-appcore/README.md)           | プロトコル非依存 NestJS ランタイム基盤                                    | `AsyncLocalStorage` リクエスト相関コンテキスト（`RequestContextModule` + `X-Request-Id` 応答ヘッダ）、`requestId` 自動付与構造化ロガー（`AppCoreLogger`）、`@nestjs/terminus` ベースの Kubernetes `/livez`・`/readyz`・`/startupz` プローブ & `SIGTERM` ドレイン制御（`HealthModule`）、プロトコル横断 `HttpException` / `body-parser` 解析補助、統合 `AppCoreModule` | REST エラー整形（RFC 9457）、OpenAPI 生成、tRPC ルーターマウント、業務固有の認証・DB 実装                |
| [`@stardustsorcery/nestjs-lib-appcore-rest`](./typescript/packages/nestjs-lib-appcore-rest/README.md) | NestJS REST / OpenAPI 基盤                                                | RFC 9457 `application/problem+json` グローバル例外フィルタ（`AppCoreRestModule`, 5xx 秘匿・非 REST ルート非干渉）、Zod v4 入出力検証・未知フィールド除去・OpenAPI 3.0 一元化（`@ZodBody`, `@ZodQuery`, `@ZodParams`, `@ZodResponse`, `@ApiProblemResponse`, `setupSwagger`）                                                                                          | プロトコル非依存のヘルスプローブ・相関コンテキスト管理、コントローラごとの手動 `try/catch` 例外変換      |
| [`@stardustsorcery/nestjs-lib-appcore-trpc`](./typescript/packages/nestjs-lib-appcore-trpc/README.md) | NestJS tRPC Express アダプタ基盤                                          | `TrpcModule`（`forRoot` / `forRootAsync`）による DI ハンドラ・`TrpcContextFactory` 解決、`RequestContextService` 連携、`BaseError` + NestJS `HttpException` 自動変換、`/trpc` 専用 Express JSON エラー分離（`PARSE_ERROR` / `PAYLOAD_TOO_LARGE`）、バッチ上限保護                                                                                                     | フレームワーク非依存の契約定義ユーティリティ、REST / OpenAPI 機能                                        |

### 共有ツール設定パッケージ（`typescript/packages/`）

| パッケージ                                                                            | 概要                                                                                                                                             |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`@stardustsorcery/tsconfig`](./typescript/packages/tsconfig/README.md)               | 厳格な TypeScript 共有設定プリセット（`base.json`, `library.json`, `nestjs.json`, `react.json`, `vite-react.json`）                              |
| [`@stardustsorcery/eslint-config`](./typescript/packages/eslint-config/README.md)     | `typescript-eslint` 型検査付き（`strictTypeChecked` + `stylisticTypeChecked`）共有 ESLint Flat Config（`base`, `nestjs`, `react`, `vite-react`） |
| [`@stardustsorcery/prettier-config`](./typescript/packages/prettier-config/README.md) | Google TypeScript Style Guide 準拠の共有 Prettier 設定                                                                                           |
| [`@stardustsorcery/vitest-config`](./typescript/packages/vitest-config/README.md)     | 明示的インポート標準の共有 Vitest 設定プリセット（`base`, `nestjs` — `unplugin-swc` デコレータメタデータ変換・`reflect-metadata` 自動読込）      |

### 統合検証アプリケーション（`typescript/apps/`）

| パッケージ                                                                | 概要                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@stardustsorcery/example-api`](./typescript/apps/example-api/README.md) | 上記 5 基盤パッケージを単一の NestJS アプリケーション（REST `/api` + tRPC `/trpc` + Swagger `/docs` + Kubernetes `/livez`, `/readyz`, `/startupz`）へ統合し、プロトコル横断の振る舞いを検証する非公開リファレンス実装 & E2E 統合テストスイート |

## パッケージ依存関係

ランタイム基盤パッケージ間の上流参照はすべて `peerDependencies`（公開時 `^1.0.0`）として宣言し、ダイヤモンド依存構成（REST + tRPC 併用等）における単一インスタンス・DI トークン共有を保証します。

```text
@stardustsorcery/lib-common (zero-dependency universal core)
  ├── @stardustsorcery/lib-trpc (framework-agnostic tRPC v11 contract & error formatting)
  │     └── @stardustsorcery/nestjs-lib-appcore-trpc ──┐
  ├── @stardustsorcery/nestjs-lib-appcore ─────────────┼── (protocol-agnostic NestJS runtime core)
  └── @stardustsorcery/nestjs-lib-appcore-rest ────────┘
```

## 開発環境セットアップ

[`.tool-versions`](./.tool-versions) に記載されたツールチェーン（Node.js・pnpm・Lefthook）を使用します。

```bash
cd typescript
pnpm install
```

## 検証・ビルドコマンド

`typescript/` ディレクトリから Turborepo 経由で全パッケージを一括実行できます：

```bash
cd typescript

# コードフォーマット検査 / 自動整形（ルートの設定・ドキュメントファイルを含む）
pnpm format:check
pnpm format

# ESLint 静的解析
pnpm lint

# TypeScript 型検査（テストコードを含む）
pnpm typecheck

# 本番ビルド（dist/ 出力）
pnpm build

# 全単体テスト・統合テスト実行
pnpm test
```

## リリースフロー

- [Conventional Commits](https://www.conventionalcommits.org/) に基づき、[`release-please-config.json`](./release-please-config.json)（`separate-pull-requests: true`・`always-update: true`・`initial-version: "0.1.0"`）および [`.release-please-manifest.json`](./.release-please-manifest.json) がパッケージ単位の独立した Release PR・CHANGELOG 生成とマニフェスト更新時の自動リベースを管理します。未公開の新規パッケージはマニフェストへ事前登録せず、`main` マージ後に `0.1.0` の初回 Release PR を自動作成させます。
- Release PR のマージ時、[`.github/workflows/release.yml`](./.github/workflows/release.yml) がリリース対象パッケージを検出し、`strategy.matrix`（`fail-fast: false`）の独立ジョブおよび OIDC Trusted Publishing（`--provenance`）で npm へ公開します（`pnpm publish` が `workspace:^` / `catalog:` を公開バージョン範囲へ自動変換します）。特定パッケージの手動リカバリ公開が必要な場合は `workflow_dispatch` から対象パッケージを個別選択して実行できます。

### 新規公開パッケージ追加手順（npm OIDC 48 時間検証ルール）

npmjs の OIDC Trusted Publisher 設定は、**設定登録後 48 時間以内に少なくとも 1 回の OIDC 公開が成功しないと自動失効（`404` トークン交換エラー）する**仕様があります。新規公開パッケージを追加する際は以下の順序で初回公開まで完了させ、OIDC バインディングを恒久化してください：

1. **リポジトリ登録（マニフェスト未登録）**: パッケージの `package.json`（`"version": "0.1.0"`・`"publishConfig": {"access": "public"}`）を作成し、[`release-please-config.json`](./release-please-config.json) と [`.github/workflows/release.yml`](./.github/workflows/release.yml)（`options` および `ORDER`）へ追加します。[`.release-please-manifest.json`](./.release-please-manifest.json) には追加しません。
2. **`0.0.0` プレースホルダー公開と Trusted Publisher 登録**: ローカル（一時ディレクトリ等）から最小構成の `0.0.0` パッケージを `npm publish --access public` で初回作成し、npmjs のパッケージ設定画面で GitHub Actions Trusted Publisher（Owner: `StardustSorcery`, Repository: `development-utilities`, Workflow: `release.yml`）を登録します。
3. **48 時間以内の初回 `0.1.0` OIDC 公開**: `main` マージ後に `release-please` が自動作成する `0.1.0` Release PR を **Trusted Publisher 登録から 48 時間以内にマージ**（依存関係の上流パッケージから順にマージ）し、GitHub Actions 経由の初回 OIDC 公開を完了させます（万一 48 時間超過で失効した場合は Trusted Publisher を再登録のうえ `workflow_dispatch` で対象パッケージを再実行します）。
