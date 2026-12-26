# `development-utilities`

業務ドメインに一切依存しない、Web エンジニアリング汎用基盤パッケージ群と統合検証アプリケーションを管理するモノレポです。すべてのパッケージは Web 業界のデファクトスタンダード（RFC 9457 Problem Details、OpenTelemetry Logs Data Model、W3C Trace Context、Kubernetes Liveness / Readiness / Startup Probe、HTTP 相関 ID 伝播、OpenAPI 3.0、tRPC v11、Standard Schema v1、ESM-first TypeScript）に準拠し、明確な責務境界（「やること・やらないこと」）に基づいて設計されています。

## ワークスペース・ディレクトリ構成

| パス                                                               | 役割・概要                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`typescript/`](./typescript/README.md)                            | TypeScript / Node.js / NestJS / Vite + React 基盤パッケージ群（`packages/` 全 14 パッケージ：アプリケーション基盤ライブラリ 9 パッケージ・共有ツール設定プリセット 5 パッケージ）および統合検証アプリ（`apps/example-api`・`apps/example-web`）。Clean Architecture 準拠の 5 カテゴリ（4 レイヤー）命名体系・責務境界・`peerDependencies` 一元化と再エクスポート禁止方針・依存関係グラフ・検証コマンドは同 README を参照。 |
| [`.tool-versions`](./.tool-versions)                               | リポジトリ共通の開発ツールチェーンバージョン定義（Node.js・pnpm・Lefthook）                                                                                                                                                                                                                                                                                                                                                |
| [`lefthook.yml`](./lefthook.yml)                                   | Git フック定義（`pre-commit`: Prettier フォーマット検査・ESLint、`pre-push`: 型検査・ビルド・全テスト）                                                                                                                                                                                                                                                                                                                    |
| [`release-please-config.json`](./release-please-config.json)       | Conventional Commits に基づくパッケージ単位の独立 Release PR・CHANGELOG 自動生成設定                                                                                                                                                                                                                                                                                                                                       |
| [`.release-please-manifest.json`](./.release-please-manifest.json) | 公開済みパッケージの現行リリースバージョンマニフェスト                                                                                                                                                                                                                                                                                                                                                                     |
| [`.github/workflows/`](./.github/workflows/)                       | CI（[`typescript-ci.yml`](./.github/workflows/typescript-ci.yml)・[`pr-title.yml`](./.github/workflows/pr-title.yml)）および npm OIDC 自動公開ワークフロー（[`release.yml`](./.github/workflows/release.yml)）                                                                                                                                                                                                             |

## 開発ツールチェーン

[`.tool-versions`](./.tool-versions)（`mise` / `asdf` 等に対応）に記載されたツールチェーン（Node.js・pnpm・Lefthook）を使用します。

```bash
# Git フック（pre-commit / pre-push）の有効化
lefthook install
```

各言語・ワークスペースの依存関係インストールおよびビルド・テスト手順については、対象ワークスペースのドキュメント（TypeScript: [`typescript/README.md`](./typescript/README.md)）を参照してください。

## リリースフロー

- [Conventional Commits](https://www.conventionalcommits.org/) に基づき、[`release-please-config.json`](./release-please-config.json)（`separate-pull-requests: true`・`always-update: true`・`initial-version: "1.0.0"`）および [`.release-please-manifest.json`](./.release-please-manifest.json) がパッケージ単位の独立した Release PR・CHANGELOG 生成とマニフェスト更新時の自動リベースを管理します。未公開の新規パッケージはマニフェストへ事前登録せず、`main` マージ後に `1.0.0` の初回 Release PR を自動作成させます。
- Release PR のマージ時、[`.github/workflows/release.yml`](./.github/workflows/release.yml) がリリース対象パッケージを検出し、`strategy.matrix`（`fail-fast: false`）の独立ジョブおよび OIDC Trusted Publishing（`--provenance`）で npm へ公開します（`pnpm publish` が `workspace:^` / `catalog:` を公開バージョン範囲へ自動変換します）。特定パッケージの手動リカバリ公開が必要な場合は `workflow_dispatch` から対象パッケージを個別選択して実行できます。

### 新規公開パッケージ追加手順（npm OIDC 48 時間検証ルール）

npmjs の OIDC Trusted Publisher 設定は、**設定登録後 48 時間以内に少なくとも 1 回の OIDC 公開が成功しないと自動失効（`404` トークン交換エラー）する**仕様があります。新規公開パッケージを追加する際は以下の順序で初回公開まで完了させ、OIDC バインディングを恒久化してください：

1. **リポジトリ登録（マニフェスト未登録）**: パッケージの `package.json`（未公開プレースホルダーに合わせた `"version": "0.0.0"`・`"publishConfig": {"access": "public"}`）を作成し、[`release-please-config.json`](./release-please-config.json) と [`.github/workflows/release.yml`](./.github/workflows/release.yml)（`options` および `ORDER`）へ追加して `main` へマージし、`release-please` に `1.0.0` の初回 Release PR を自動作成させます。[`.release-please-manifest.json`](./.release-please-manifest.json) には追加しません。
2. **`0.0.0` プレースホルダー公開と Trusted Publisher 手動登録**: ローカル（一時ディレクトリ等）から依存関係を持たない空の最小構成 `0.0.0` パッケージを `npm publish --access public` で初回公開し、npmjs のパッケージ設定画面で GitHub Actions Trusted Publisher（Owner: `StardustSorcery`, Repository: `development-utilities`, Workflow: `release.yml`）を手動登録します。
3. **48 時間以内の初回 `1.0.0` OIDC 公開（CI デプロイ）**: `main` マージ後に `release-please` が自動作成した `1.0.0` Release PR を **Trusted Publisher 登録から 48 時間以内にマージ**（依存関係の上流パッケージから順にマージ）し、GitHub Actions 経由の初回 OIDC 公開を完了させます（万一 48 時間超過で失効した場合は Trusted Publisher を再登録のうえ `workflow_dispatch` で対象パッケージを再実行します）。
