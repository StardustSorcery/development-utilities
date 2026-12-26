# `@stardustsorcery/example-web`

[`@stardustsorcery/example-api`](../example-api/README.md) のフロントエンド対として、Vite + React 19 向けの共通パッケージ群および共有開発ツール設定プリセット（1 行 `tsconfig.json`・4 行 `.mjs` 設定）を `peerDependencies` 一元化・`export *` 再エクスポート禁止・事前ビルド static 配置ファースト方針のもと単一 SPA へ明示統合し、DOM 統合テストおよび実 `vite build` で網羅的に検証するためのプライベートリファレンスアプリケーションです。

- [`@stardustsorcery/lib-common`](../../packages/lib-common/README.md)（**L1 `domain` / 全層**）: トランスポート非依存のセマンティックエラー階層（`BaseError` / `ValidationError` / `ConflictError` 等 12 カテゴリ）、`x-request-id` 相関 ID 採番・検証、ユニバーサル構造化ロギング
- [`@stardustsorcery/vite-react-lib-common`](../../packages/vite-react-lib-common/README.md)（**L2 `presentation` / 汎用 UI 層**）: `LoggerProvider`・構造化バインディングメモ化対応 `useLogger`・React 19 `createRoot` エラーフック & `logReactError`
- [`@stardustsorcery/lib-trpc`](../../packages/lib-trpc/README.md)（**L3a `contract` 層**）: `@trpc/server` 直接インポート不要・`StandardTrpcErrorShape` 自動組み込みのポータブル契約初期化（`createContractTrpc`）およびテストハーネス用ハンドラ注入（`implementRouter`）
- [`@stardustsorcery/vite-react-lib-trpc`](../../packages/vite-react-lib-trpc/README.md)（**L3b `presentation/trpc` クライアント層**）: `httpBatchLink` 既定・リクエスト／バッチ単位の `x-request-id` 自動注入を備えた `createWebTrpcClient`、型付き Context 生成 `createTrpcClientContext`、およびワイヤーエラー抽出 `extractTrpcClientErrorData`
- [`@stardustsorcery/vite-react-lib-appcore`](../../packages/vite-react-lib-appcore/README.md)（**L4 `app` コンポジションルート & `./testing`**）: `startWebApp` 統一起動ランナー、`AppCoreProvider` + `AppErrorBoundary`、Standard Schema v1 準拠ランタイム設定ローダー（`loadWebRuntimeConfig` / `createRuntimeConfigContext` — `url: false` 事前ビルド static 配置モードおよび静的 `/config.json` 上書きモード両対応）、および `./testing` の `renderWithAppCore` / `createTestWebLogger`
- [`@stardustsorcery/tsconfig`](../../packages/tsconfig/README.md) / [`@stardustsorcery/eslint-config`](../../packages/eslint-config/README.md) / [`@stardustsorcery/vite-config`](../../packages/vite-config/README.md) / [`@stardustsorcery/vitest-config`](../../packages/vitest-config/README.md): `./vite-react` 共有プリセットによるゼロ・ボイラープレート構成（`defineViteReactConfig({ devProxy })`、`globals: false` 互換の React Testing Library 自動 `cleanup()` + `@testing-library/jest-dom/vitest` セットアップ）

## ディレクトリ構成（Clean Architecture レイヤー分離）

```text
apps/example-web/
├── index.html               # Vite エントリ HTML（#root マウントターゲット）
├── tsconfig.json            # 1 行継承: @stardustsorcery/tsconfig/vite-react.json
├── eslint.config.mjs        # 4 行設定: @stardustsorcery/eslint-config/vite-react
├── vitest.config.mjs        # 4 行設定: @stardustsorcery/vitest-config/vite-react
├── vite.config.mjs          # defineViteReactConfig({ devProxy }) によるローカル API プロキシ設定
└── src/
    ├── main.tsx             # L4 App 層: void startWebApp(createExampleWebStartOptions()) による 1 行起動
    ├── bootstrap.tsx        # L4 App 層: ランタイム設定ロード + tRPC クライアント生成 + Provider 合成
    ├── app.tsx              # Presentation ルートシェル（RuntimeStatusBar + TaskBoard）
    ├── config/
    │   └── web-config.ts    # Zod v4 (Standard Schema v1) 設定スキーマ + createRuntimeConfigContext
    ├── trpc/
    │   ├── contract.ts      # L3a 契約層: createContractTrpc による example-api 互換ポータブル契約
    │   └── client.ts        # L3b 通信層: createWebTrpcClient + createTrpcClientContext
    ├── components/          # L2/L3b UI 層: useRuntimeConfig / useLogger / useTrpcClient / extractTrpcClientErrorData
    └── integration-test/    # renderWithAppCore + startWebApp + fetch スタブによる全パッケージ横断 DOM 統合テスト
```

## ランタイム設定スキーマ（`src/config/web-config.ts`）

| キー                    | 型 / 既定値                                           | 説明                                                                           |
| ----------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------ |
| `VITE_APP_PROFILE`      | `'local' \| 'dev' \| 'staging' \| 'prod'` (`'local'`) | 実行プロファイル識別子                                                         |
| `VITE_APP_TITLE`        | `string` (`'StardustSorcery Task Console'`)           | ヘッダーステータスバーに表示するアプリケーションタイトル                       |
| `VITE_API_BASE_URL`     | `string` (`'/trpc'`)                                  | `createWebTrpcClient` の接続先エンドポイント URL                               |
| `VITE_DEFAULT_ACTOR_ID` | `string \| undefined` (`undefined`)                   | 更新系 tRPC ミューテーション送出時に付与する既定 `x-actor-id` ヘッダ値（任意） |

- **単一ビルド成果物の複数環境 static 配置**: 既定の `url: '/config.json'`（`required: false`）では、静的ホスティング／ConfigMap 上に `/config.json` が存在する場合は `cache: 'no-store'` で取得して `import.meta.env` を上書き検証し、未配置時（`404` または SPA の `text/html` フォールバック応答時）は自動的にビルド時 `import.meta.env` のみで検証・起動します。
- **環境別事前ビルド static 配置**: `configUrl: false`（`loadWebRuntimeConfig({ url: false })`）を指定するとネットワーク `fetch` を一切行わず、ビルド時 `import.meta.env` のみを検証して起動します。

## 連携 tRPC プロシージャ一覧（ベースパス `/trpc`）

| Procedure       | Type       | Auth (`x-actor-id`) | 説明                                                                      |
| --------------- | ---------- | ------------------- | ------------------------------------------------------------------------- |
| `ping`          | `query`    | 不要                | 疎通・タイムスタンプ確認                                                  |
| `meta.whoami`   | `query`    | 不要                | 現在の相関 `requestId` およびアクターロール（`member` / `anonymous`）取得 |
| `tasks.list`    | `query`    | 不要                | 初回マウント時に `meta.whoami` と単一 HTTP バッチ（`batch=1`）で並列取得  |
| `tasks.getById` | `query`    | 不要                | UUID 指定でタスク取得                                                     |
| `tasks.create`  | `mutation` | 必須                | タスク作成（重複時は `CONFLICT` / `DUPLICATE_TASK_TITLE` を UI に表示）   |
| `tasks.update`  | `mutation` | 必須                | タスク更新                                                                |
| `tasks.remove`  | `mutation` | 必須                | タスク削除                                                                |

## 統合テスト構成（`src/integration-test/`）

- `task-board-trpc.integration.spec.tsx`: `renderWithAppCore` + `@testing-library/user-event` + カスタム `fetch` ハーネス（`implementRouter` + `fetchRequestHandler`）を用い、初回 `meta.whoami`・`tasks.list` の HTTP バッチ集約と `x-request-id` 自動注入、タスク作成・削除操作による DOM 更新と構造化ログ記録、`extractTrpcClientErrorData` による `StandardTrpcErrorData`（`409 DUPLICATE_TASK_TITLE`・`401 ACTOR_REQUIRED`・5xx 内部エラーメッセージ秘匿化と `requestId` 表示）を検証
- `error-boundary.integration.spec.tsx`: コンポーネント描画クラッシュに対する `AppErrorBoundary` の捕捉、インメモリ `logs` への構造化 `React component error` 記録、`AppErrorFallback` の表示、および `Retry render`（`reset()`）による正常描画への復帰を検証
- `bootstrap.integration.spec.tsx`: 実 DOM `#root` コンテナに対する `startWebApp` コンポジションルート起動と `unmount()` クリーンアップを、`url: false`（通信ゼロの事前ビルド static 配置モード）・`/config.json` ランタイム上書きモード・SPA `text/html` フォールバック・不正設定値の `ValidationError` fail-fast 検証にわたって網羅的に検証

## 実行コマンド

`typescript/` ディレクトリから実行します：

```bash
# ローカル開発サーバー起動（既定 http://localhost:5173、/trpc・/api は http://127.0.0.1:3000 へプロキシ）
pnpm --filter @stardustsorcery/example-web dev

# DOM 統合テスト実行（Vitest + jsdom）
pnpm --filter @stardustsorcery/example-web test

# 本番用静的アセットビルド（dist/ 出力）とローカルプレビュー
pnpm --filter @stardustsorcery/example-web build
pnpm --filter @stardustsorcery/example-web preview
```
