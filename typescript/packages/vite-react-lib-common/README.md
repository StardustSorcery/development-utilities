# `@stardustsorcery/vite-react-lib-common`

Clean Architecture 準拠の 5 カテゴリ（4 レイヤー）命名体系の L2 `{framework}-lib-common` に位置づく、Vite + React（React 18 / 19 対応）フロントエンドアプリケーション向けの構造化ロギング・環境変数境界アダプタパッケージです。[`@stardustsorcery/lib-common`](../lib-common/README.md)（`peerDependencies`）のユニバーサルロギングコアに対し、Vite 環境変数解決境界・React Context / Hook・`ErrorBoundary` および React 19 `createRoot` エラーハンドラ連携を提供します。

- **Vite `import.meta.env` 構成境界（`createWebLogger`, `resolveViteLoggerEnv`, `resolveLogLevelFromViteEnv`）**: `node_modules` 内で `import.meta.env` を暗黙参照せず、アプリケーションのコンポジションルートから渡された `ViteEnvLike`（`DEV`, `PROD`, `MODE`, `VITE_LOG_LEVEL`）を決定論的に検証・解決して DevTools 最適化済みの `'web'` プリセットロガーを生成します。
- **React 18 / 19 対応 Context & Hook（`LoggerProvider`, `useLogger`）**: Provider 未配置時でも安全な `NOOP_LOGGER` を既定値とし、`useLogger(bindings)` にインラインオブジェクトを渡しても正規化後のキー／値内容が同一である限りメモ化された子ロガー（`logger.child(bindings)`）を安定して返します。
- **React エラー境界 & ルートエラーハンドラ（`logReactError`, `createReactRootErrorHandlers`）**: クラス `ErrorBoundary` の `componentDidCatch` や React 19 `createRoot` / `hydrateRoot` の `onUncaughtError`・`onCaughtError`・`onRecoverableError` へそのまま接続でき、可変な内部 React Fiber インスタンスを漏洩させることなく `componentStack`・`digest`・境界コンポーネント名・`BaseError` / `cause` 連鎖を `lib-common` の単一パイプラインで構造化出力します。

## 責務境界（やること・やらないこと）

| やること（`vite-react-lib-common` の責務）                                                                        | やらないこと（他パッケージ・アプリ層の責務）                                                                    |
| ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| アプリ側から渡された `ViteEnvLike`（`DEV`, `PROD`, `MODE`, `VITE_LOG_LEVEL`）からの `level` 解決と fail-fast 検証 | `@stardustsorcery/lib-common` シンボルの再エクスポート（`export *` 無。エラー・相関 ID・ロガー型は直接 import） |
| React 18 / 19 ランタイム互換の `LoggerProvider` と値等価メモ化付き `useLogger(bindings?)` Hook                    | ログレコード正規化・`BaseError` シリアライズ・DevTools 引数整形本体（`lib-common` に完全委譲）                  |
| `ErrorBoundary` / React 19 `createRoot` エラーフックから安全な診断属性のみを抽出する薄いロギングアダプタ          | ビルド済みライブラリ内部での `import.meta.env` や `process.env` の暗黙参照                                      |
| React ツリー内外で単一の `lib-common` `Logger` インスタンスを共有するための初期化境界                             | HTTP / tRPC クライアント統合（`vite-react-lib-trpc` の責務）・OTLP ネットワーク送信・外部 SaaS SDK への直接結合 |

## インストール

```bash
pnpm add @stardustsorcery/vite-react-lib-common @stardustsorcery/lib-common
```

Peer dependencies: `@stardustsorcery/lib-common`（`^1.0.0`）, `react`（`^18.0.0 || ^19.0.0`）

## クイックスタート（Vite + React 19 `createRoot` / `ErrorBoundary` / `useLogger`）

`createWebLogger` で生成したルート `Logger` インスタンスは、React コンポーネントツリー外（`fetch` / `@trpc/client` リンク、TanStack Query、ルーター等）ではモジュールスコープの `.child(...)` として共有し、React ツリー内には `LoggerProvider` と `useLogger` で配布します。

```tsx
import {Component, StrictMode, type ErrorInfo, type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {
  UpstreamError,
  resolveRequestId,
  type Logger,
} from '@stardustsorcery/lib-common';
import {
  LoggerProvider,
  createReactRootErrorHandlers,
  createWebLogger,
  logReactError,
  useLogger,
} from '@stardustsorcery/vite-react-lib-common';

// 1. コンポジションルートで Vite の import.meta.env を渡して Web ロガーを生成
//    VITE_LOG_LEVEL 未指定時は DEV -> 'debug'、PROD -> 'warn' に自動解決
export const appLogger = createWebLogger({
  env: import.meta.env,
  bindings: {app: 'web-checkout'},
});

// 2. React ツリー外（API クライアント等）でも同じロガーと lib-common ユーティリティを共用
const apiLogger = appLogger.child({layer: 'api-client'});

export function createCorrelationHeaders(): Record<string, string> {
  const requestId = resolveRequestId(undefined);
  apiLogger.debug('Prepared outbound request', {requestId});
  return {'x-request-id': requestId};
}

// 3. ErrorBoundary の componentDidCatch から構造化エラーログを記録
interface AppErrorBoundaryProps {
  readonly logger: Logger;
  readonly children: ReactNode;
}

export class AppErrorBoundary extends Component<
  AppErrorBoundaryProps,
  {readonly hasError: boolean}
> {
  override state = {hasError: false};

  static getDerivedStateFromError(): {readonly hasError: boolean} {
    return {hasError: true};
  }

  override componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    logReactError(this.props.logger, error, errorInfo, {
      boundary: 'AppErrorBoundary',
    });
  }

  override render(): ReactNode {
    return this.state.hasError ? (
      <p>Something went wrong.</p>
    ) : (
      this.props.children
    );
  }
}

// 4. コンポーネント内では useLogger(bindings?) でメモ化された子ロガーを取得
export function CheckoutButton({cartId}: {readonly cartId: string}): ReactNode {
  const log = useLogger({component: 'CheckoutButton', cartId});

  const handleClick = (): void => {
    const error = new UpstreamError('Payment gateway timeout', {
      cause: new Error('ETIMEDOUT'),
    });
    log.error('Checkout submission failed', {error});
  };

  return <button onClick={handleClick}>Pay now</button>;
}

// 5. React 19 createRoot のエラーフック（onUncaughtError / onCaughtError / onRecoverableError）へ一括接続
const container = document.getElementById('root');
if (container !== null) {
  const root = createRoot(container, {
    ...createReactRootErrorHandlers(appLogger),
  });
  root.render(
    <StrictMode>
      <LoggerProvider logger={appLogger}>
        <AppErrorBoundary logger={appLogger}>
          <CheckoutButton cartId="cart-42" />
        </AppErrorBoundary>
      </LoggerProvider>
    </StrictMode>,
  );
}
```

## 個別機能の詳細

### 1. Vite 環境変数解決境界（`createWebLogger`, `resolveViteLoggerEnv`, `resolveLogLevelFromViteEnv`）

- **`VITE_LOG_LEVEL` の優先検証（`resolveLogLevelFromViteEnv`）**: `env?.VITE_LOG_LEVEL` に非空文字列が指定されている場合、前後空白除去・小文字化のうえで `'debug' | 'info' | 'warn' | 'error' | 'silent'` を検証し、不正値（または非文字列値）には起動時に fail-fast な `RangeError` を送出します。
- **開発／本番モードからの既定レベル解決**: `VITE_LOG_LEVEL` が未設定または空白のみの場合、`PROD === true` なら `'warn'`、`DEV === true` なら `'debug'`、`DEV === false` なら `'warn'`、`MODE` が `'development'` または `'test'` なら `'debug'`、それ以外はすべて fail-safe な `'warn'` を返します。
- **`createWebLogger(options)`**: `options.logger` が渡された場合はそのインスタンスをそのまま返します。それ以外は `preset` を既定 `'web'` に補完し、`options.level` 未指定かつ `options.env` 指定時のみ `resolveLogLevelFromViteEnv(options.env)` でレベルを解決して `lib-common` の `createLogger` に委譲します（`level` と `env` の両方を省略した場合は `createLogger` 既定の `'info'` となります）。

### 2. React Context & Hook（`LoggerProvider`, `useLogger`）

- **React 18 / 19 両対応ランタイム**: `LoggerProvider` は `createElement(LoggerContext.Provider, {value: logger}, children)` で描画するため、React 18 と React 19 の双方でそのまま動作します。
- **安全なデフォルトと安定メモ化**: `LoggerProvider` 外で `useLogger()` を呼び出した場合は `NOOP_LOGGER` が返されるため、単体テスト等で Provider を省略しても例外になりません。`useLogger(bindings)` はキー順序に依存しない正規化シリアライズと `error` 参照保持を組み合わせて `useMemo` しており、毎レンダーでインラインオブジェクト `{component: 'Card', itemId}` を渡しても内容が変化しない限り同一の `Logger` インスタンスを維持します。

### 3. React エラーハンドリング補助（`logReactError`, `createReactRootErrorHandlers`）

- **レベル短絡評価**: ログ出力前に `logger.isLevelEnabled(level)` を判定するため、`'silent'` 設定時や閾値未満のレベルでは属性抽出やオブジェクト生成を行いません。
- **Fiber 非漏洩の安全な診断属性抽出**: `ReactErrorInfoLike` から非空の `componentStack`・`digest`、および React 19 `onCaughtError` で渡される `errorBoundary` インスタンスのコンポーネント名文字列（`displayName` または `constructor.name`）のみを安全に抽出し、循環・巨大オブジェクトである内部 Fiber ツリーをログペイロードへ漏洩させません。
- **`createReactRootErrorHandlers(logger, bindings?)`**: React 19 の `createRoot` / `hydrateRoot` オプションにスプレッド展開できる凍結オブジェクト `{onUncaughtError, onCaughtError, onRecoverableError}` を返します（`onUncaughtError` -> `'error'` `'Uncaught React error'`、`onCaughtError` -> `'error'` `'Caught React error'`、`onRecoverableError` -> `'warn'` `'Recoverable React error'`）。

## 主なエクスポート一覧

| シンボル                                                  | 用途                                                                                                                      |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `createWebLogger` / `WebLoggerOptions`                    | `preset: 'web'` 既定・`ViteEnvLike` レベル補完付きの `Logger` 生成関数および設定型                                        |
| `resolveViteLoggerEnv` / `resolveLogLevelFromViteEnv`     | `ViteEnvLike`（`DEV`, `PROD`, `MODE`, `VITE_LOG_LEVEL`）から `level` と `preset: 'web'` を決定論的に解決する純粋関数群    |
| `ViteEnvLike` / `WebLogPreset` / `ResolvedViteLoggerEnv`  | Vite `ImportMetaEnv` 互換の環境変数入力型および解決結果型                                                                 |
| `LoggerProvider` / `LoggerProviderProps`                  | React コンポーネントツリーへ `Logger` を配布する Context Provider コンポーネント                                          |
| `useLogger`                                               | Context から `Logger`（`bindings` 指定時は値等価メモ化された `child(bindings)`、未配置時は `NOOP_LOGGER`）を取得する Hook |
| `logReactError`                                           | `ErrorBoundary.componentDidCatch` 等から `componentStack` / `digest` / `{error}` を安全に構造化記録するヘルパー関数       |
| `createReactRootErrorHandlers` / `ReactRootErrorHandlers` | React 19 `createRoot` / `hydrateRoot` 用の `{onUncaughtError, onCaughtError, onRecoverableError}` ハンドラ生成関数・型    |
| `ReactErrorInfoLike`                                      | `React.ErrorInfo` および React 19 ルートエラーコールバックと互換のエラー情報構造型                                        |
