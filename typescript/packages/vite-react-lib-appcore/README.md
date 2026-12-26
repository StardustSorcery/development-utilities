# `@stardustsorcery/vite-react-lib-appcore`

Clean Architecture 準拠の 5 カテゴリ（4 レイヤー）命名体系の **L4 `{framework}-lib-appcore`** に位置づく、**App 層（コンポジションルート・`src/main.tsx`・DOM 統合テスト）専用の Vite + React（React 18 / 19 対応）アプリケーションカーネルパッケージ**です。

[`@stardustsorcery/nestjs-lib-appcore`](../nestjs-lib-appcore/README.md) のフロントエンド対称パッケージとして、[`@stardustsorcery/vite-react-lib-common`](../vite-react-lib-common/README.md) と [`@stardustsorcery/lib-common`](../lib-common/README.md) を土台に、**統一ブートストラップ（`startWebApp`, `mountWebApp`）**・**事前ビルド static 配置＆コンテナ両対応の Standard Schema v1 ランタイム設定境界（`loadWebRuntimeConfig`, `resolveWebRuntimeConfig`, `createRuntimeConfigContext`）**・**標準エラー境界＆コア Provider（`AppCoreProvider`, `AppErrorBoundary`）**、ならびに **`./testing` DOM 統合テストハーネス（`renderWithAppCore`, `createTestWebLogger`）** をランタイム `"dependencies"` ゼロ（100% `peerDependencies`）で一元提供します。

- **バックエンド（BFF / API）のフレームワーク・言語・プロトコル完全非依存**:
  - NestJS・tRPC・TanStack Query・React Router・Zod 等へのランタイム依存を一切持ちません。接続先の BFF や API が NestJS・Hono・Go・Rust・Python・API Gateway・REST / OpenAPI・tRPC 等いずれであっても直交して利用できます（TypeScript tRPC 契約を使う場合は L3b `@stardustsorcery/vite-react-lib-trpc` を選択的に組み合わせます）。
- **本番「事前ビルド static 配置」ファーストのランタイム設定境界（`loadWebRuntimeConfig`, `resolveWebRuntimeConfig`, `createRuntimeConfigContext`）**:
  - アプリケーション固有の Node.js / Express サーバーによる HTML `<head>` 文字列置換を必要とせず、`vite build` が出力する純粋な静的アセット（`dist/`）のまま以下 2 つの本番配信モデルを第一級サポートします：
    1. **環境別事前ビルド static 配置（`url: false` または同期 `resolveWebRuntimeConfig`）**: 追加 HTTP リクエストを一切発生させず（ゼロ・ネットワーク）、ビルド時 `import.meta.env.VITE_*` を Standard Schema v1（Zod v4 / Valibot / ArkType 等）で検証・凍結して起動します。
    2. **単一ビルド成果物の複数環境プロモーション（`/config.json` モード）**: CDN / オブジェクトストレージや Kubernetes `ConfigMap` で並置された静的 `/config.json` を `cache: 'no-store'` で取得し、プロトタイプ汚染を防止しつつ `env` < `remoteJson` < `overrides` の優先順でマージ・検証します。`required: false`（既定）時は `404` や SPA フォールバックの `text/html`（`index.html`）応答を安全にスキップして `import.meta.env` へフォールバックし、壊れた JSON 構文・`5xx` 応答・スキーマ違反には `UpstreamError` / `ValidationError` で fail-fast に検知します。
- **統一ブートストラップ & エラー境界（`startWebApp`, `mountWebApp`, `AppCoreProvider`, `AppErrorBoundary`）**:
  - `#root` コンテナ解決、`createWebLogger` 生成（`bindings.service` & `resource['service.name']` 自動付与）、React 19 `createRoot` エラーハンドラ配線、未捕捉 `window` `'error'` / `'unhandledrejection'` リスナー登録（`unmount()` 時自動解除）、`<StrictMode><AppCoreProvider>` 描画を 1 関数に集約します。
  - 設定ロード失敗等の起動時例外は `logger.error('Failed to bootstrap web application', { error })` で必ず構造化記録したうえで再送出するため、サイレントな白画面障害を防ぎます。
- **DOM 統合テストハーネス（`@stardustsorcery/vite-react-lib-appcore/testing`）**:
  - コンソール出力を汚さないインメモリ記録ロガー `createTestWebLogger()` と、`@testing-library/react` の `render` に `AppCoreProvider` を自動ラップする `renderWithAppCore(ui, options?)`（`{ ...renderResult, logger, logs }`）を提供します。

## 責務境界（やること・やらないこと）

| やること（`vite-react-lib-appcore` の責務）                                                                                     | やらないこと（他パッケージ・アプリ層の責務）                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `startWebApp` / `mountWebApp` による `#root` 解決・`createWebLogger`・`createRoot` エラーフック・グローバル例外ログ結線         | `domain` / `usecase` / 汎用 UI コンポーネント層からの被参照（コンポーネント内ログは `vite-react-lib-common` を使用） |
| 事前ビルド static 配置（`url: false`）および静的 `/config.json` マージに対応した Standard Schema v1 ランタイム設定検証・Context | Express / Node.js サーバーによる HTML `<head>` 環境変数インライン置換（静的アセット不変性と CSP 安全性を維持）       |
| `LoggerProvider` と `logReactError` 結線済み `AppErrorBoundary`（`reset()` / `resetKeys` 対応）を統合した `AppCoreProvider`     | tRPC・REST・TanStack Query・React Router・Zod 等の特定通信／ルーティング／バリデータへのランタイム依存               |
| `./testing` サブパスでの `createTestWebLogger` および Testing Library 統合ヘルパー `renderWithAppCore` の提供                   | `@stardustsorcery/lib-common` / `@stardustsorcery/vite-react-lib-common` シンボルの再エクスポート（`export *` 無）   |

## インストール

```bash
pnpm add @stardustsorcery/vite-react-lib-appcore @stardustsorcery/vite-react-lib-common @stardustsorcery/lib-common
```

- 必須 `peerDependencies`: `@stardustsorcery/lib-common`, `@stardustsorcery/vite-react-lib-common`, `react`（`^18.0.0 || ^19.0.0`）, `react-dom`（`^18.0.0 || ^19.0.0`）
- 任意 `peerDependencies`（`peerDependenciesMeta` `optional: true`）:
  - `./testing` 利用時: `@testing-library/react`（`^16.0.0`）

## クイックスタート

### 1. 標準コンポジションルート（`startWebApp` + `/config.json` ランタイム設定境界）

単一の静的ビルド成果物（`dist/`）をローカル Vite 開発サーバー・ステージング・本番へ配置する場合、`url: '/config.json'`（既定、`required: false`）を指定するだけで、`/config.json` 未配置環境では `import.meta.env` に自動フォールバックし、配置環境では `/config.json` の値で上書き検証されます。

```tsx
// src/main.tsx
import {
  createRuntimeConfigContext,
  startWebApp,
} from '@stardustsorcery/vite-react-lib-appcore';
import {useLogger} from '@stardustsorcery/vite-react-lib-common';
import type {ReactElement} from 'react';
import {z} from 'zod';

const webConfigSchema = z.object({
  VITE_APP_PROFILE: z.enum(['local', 'dev', 'prod']).default('local'),
  VITE_API_BASE_URL: z.string().min(1).default('/api'),
});
export type WebConfig = z.output<typeof webConfigSchema>;

export const {RuntimeConfigProvider, useRuntimeConfig} =
  createRuntimeConfigContext<WebConfig>({displayName: 'AppWebConfig'});

function App(): ReactElement {
  const config = useRuntimeConfig();
  const log = useLogger({component: 'App'});

  return (
    <button
      type="button"
      onClick={() => {
        log.info('Calling backend API', {apiBaseUrl: config.VITE_API_BASE_URL});
      }}
    >
      Connected to {config.VITE_API_BASE_URL} ({config.VITE_APP_PROFILE})
    </button>
  );
}

void startWebApp({
  serviceName: 'app-web',
  env: import.meta.env,
  runtimeConfig: {
    schema: webConfigSchema,
    url: '/config.json',
  },
  app: ({config}) => (
    <RuntimeConfigProvider config={config}>
      <App />
    </RuntimeConfigProvider>
  ),
});
```

### 2. 環境別事前ビルド static 配置モード（`url: false` / `resolveWebRuntimeConfig`）

Firebase Hosting・Cloudflare Pages・S3 + CloudFront 等へ環境別に事前ビルドして static 配置し、起動時の `/config.json` ネットワークリクエストをゼロにしたい場合は `url: false`（または同期 `resolveWebRuntimeConfig` + `mountWebApp`）を使用します。

```tsx
import {
  mountWebApp,
  resolveWebRuntimeConfig,
} from '@stardustsorcery/vite-react-lib-appcore';
import {z} from 'zod';

const config = resolveWebRuntimeConfig({
  schema: z.object({
    VITE_API_BASE_URL: z.string().url(),
  }),
  env: import.meta.env,
});

mountWebApp({
  serviceName: 'static-portal-web',
  env: import.meta.env,
  app: <main data-api={config.VITE_API_BASE_URL}>Ready</main>,
});
```

### 3. カスタムフォールバック & リカバリ付きエラー境界（`AppErrorBoundary`）

部分的なサブツリー単位でも `AppErrorBoundary` を配置でき、`logReactError` による構造化エラー記録と `reset()` / `resetKeys` による再試行 UI を統一できます。

```tsx
import {AppErrorBoundary} from '@stardustsorcery/vite-react-lib-appcore';
import type {ReactElement} from 'react';

export function WidgetSection({
  activeTab,
}: {
  readonly activeTab: string;
}): ReactElement {
  return (
    <AppErrorBoundary
      boundaryName="WidgetSectionBoundary"
      resetKeys={[activeTab]}
      fallback={({error, reset}) => (
        <div role="alert">
          <p>{error instanceof Error ? error.message : 'Unexpected error'}</p>
          <button
            type="button"
            onClick={() => {
              reset();
            }}
          >
            Retry
          </button>
        </div>
      )}
    >
      <div>Tab: {activeTab}</div>
    </AppErrorBoundary>
  );
}
```

### 4. DOM 単体・統合テストハーネス（`@stardustsorcery/vite-react-lib-appcore/testing`）

`renderWithAppCore` は既定でコンソールを一切汚さないインメモリ `createTestWebLogger()` と `AppCoreProvider` を自動注入するため、DOM アサーションと構造化ログ出力の検証を同じテスト内で簡潔に記述できます。

```tsx
import '@testing-library/jest-dom/vitest';
import {renderWithAppCore} from '@stardustsorcery/vite-react-lib-appcore/testing';
import {useLogger} from '@stardustsorcery/vite-react-lib-common';
import {fireEvent} from '@testing-library/react';
import type {ReactElement} from 'react';
import {describe, expect, it} from 'vitest';

function SaveButton(): ReactElement {
  const log = useLogger({component: 'SaveButton'});
  return (
    <button
      type="button"
      onClick={() => {
        log.info('Saved draft', {draftId: 'd-1'});
      }}
    >
      Save
    </button>
  );
}

describe('SaveButton', () => {
  it('renders inside AppCoreProvider and captures structured logs in memory', () => {
    const {getByRole, logs} = renderWithAppCore(<SaveButton />);

    fireEvent.click(getByRole('button', {name: 'Save'}));

    expect(logs).toContainEqual(
      expect.objectContaining({
        level: 'info',
        message: 'Saved draft',
        attributes: {
          component: 'SaveButton',
          draftId: 'd-1',
        },
      }),
    );
  });
});
```

## 主なエクスポート一覧

### `@stardustsorcery/vite-react-lib-appcore`（`.`）

| シンボル                                                                                                      | 用途                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `startWebApp` / `StartWebAppOptions` / `RunningWebApp` / `WebAppBootstrapContext`                             | ランタイム設定ロード・構造化ロガー初期化・`mountWebApp`・起動失敗ログ出力を統合した非同期ブートストラップランナー・型群 |
| `mountWebApp` / `MountWebAppOptions` / `MountedWebApp`                                                        | `#root` 解決・`createRoot` エラーハンドラ・`window` 未捕捉エラー監視・`<StrictMode><AppCoreProvider>` 同期マウント関数  |
| `loadWebRuntimeConfig` / `LoadWebRuntimeConfigOptions`                                                        | `/config.json`（または `url: false` ゼロ fetch）と `env` / `overrides` を安全マージして Standard Schema v1 検証する関数 |
| `resolveWebRuntimeConfig` / `ResolveWebRuntimeConfigOptions`                                                  | `env` と `overrides` を同期的に Standard Schema v1 検証・凍結して返す事前ビルド static 向け設定解決関数                 |
| `RuntimeConfigStandardSchemaV1` / `RuntimeConfigStandardSchemaResult` / `RuntimeConfigStandardSchemaIssue`    | Zod / Valibot / ArkType 等をランタイム依存ゼロで受け入れる Standard Schema v1 構造インターフェース群                    |
| `createRuntimeConfigContext` / `CreateRuntimeConfigContextOptions` / `RuntimeConfigContextSuite` / `...Props` | 型安全な `{ RuntimeConfigProvider, useRuntimeConfig }` ペアをモジュールスコープで生成する凍結 Context ファクトリ        |
| `AppCoreProvider` / `AppCoreProviderProps`                                                                    | `LoggerProvider` とルート `AppErrorBoundary` を合成するアプリケーション層コア Provider                                  |
| `AppErrorBoundary` / `AppErrorBoundaryProps` / `AppErrorBoundaryFallbackProps`                                | `logReactError` 構造化エラーログ・レンダー関数 `fallback({ error, reset })`・`resetKeys` を備えた標準エラー境界         |

### `@stardustsorcery/vite-react-lib-appcore/testing`（`./testing`）

| シンボル                                                                     | 用途                                                                                                         |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `createTestWebLogger` / `CreateTestWebLoggerOptions` / `TestWebLoggerSuite`  | コンソール出力なしのインメモリ `Logger`（`{ logger, records, clear }`、既定 `level: 'debug'`）を生成する関数 |
| `TestWebLogRecord`                                                           | `createTestWebLogger` / `renderWithAppCore` が記録する不変構造化ログレコード型                               |
| `renderWithAppCore` / `RenderWithAppCoreOptions` / `RenderWithAppCoreResult` | `@testing-library/react` の `render` を `AppCoreProvider` + テストロガーでラップし `{ logger, logs }` を返す |
