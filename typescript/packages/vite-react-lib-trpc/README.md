# `@stardustsorcery/vite-react-lib-trpc`

Clean Architecture 準拠の 5 カテゴリ（4 レイヤー）命名体系の L3b `{framework}-lib-{stack}` に位置づく、Vite + React（React 18 / 19 対応）フロントエンドアプリケーション向けの型安全 tRPC v11 クライアント & React Context / Hook ラッパーパッケージです。[`@stardustsorcery/lib-trpc`](../lib-trpc/README.md) で定義した契約ルーター型（`AppRouter`）と `@trpc/client` v11（`routerType<TRouter>()` 方式）を接続し、ブラウザ環境に最適化されたバッチ通信・リクエスト相関 ID（`x-request-id`）自動付与・複数サービス対応の型安全 Context ファクトリ・標準エラーデータ抽出を提供します。

- **ブラウザ最適な既定バッチ通信（既定 `batch: true` / `httpBatchLink`）**: 単一ユーザーのブラウザタブ環境では、同一レンダーサイクル／イベントループ tick 内で複数コンポーネントが並行発行したクエリを 1 本の HTTP リクエストへ安全に合流できるため、`createWebTrpcClient` は `httpBatchLink` を既定としています（`batch: false` による `httpLink` 切替や `batch: { maxURLLength?, maxItems? }` によるバッチ上限設定にも対応）。
- **リクエスト相関 ID 自動採番・付与（既定 `injectRequestId: true`）**: [`@stardustsorcery/lib-common`](../lib-common/README.md) の `resolveRequestId` / `REQUEST_ID_HEADER` を用い、送信される各 HTTP リクエスト（またはバッチリクエスト）ごとに新鮮な相関 ID（既定 UUID v4、カスタム `generateRequestId` 指定時は検証のうえ適用）を `x-request-id` ヘッダへ自動付与します。呼び出し側が明示した `x-request-id` は上書きせず、サードパーティ CORS 制約等がある場合は `injectRequestId: false` で無効化できます。
- **React 18 / 19 & React Compiler 対応の型安全 Context ファクトリ（`createTrpcClientContext<AppRouter>()`）**: 凍結オブジェクト `{ TrpcClientProvider, useTrpcClient }` を生成します。`createElement(Context.Provider, ...)` 描画により React 18 / 19 双方で動作し、Provider 未配置時は明示的な `Error` を送出します。複数バックエンド（`CoreRouter`, `AuthRouter` 等）に対してもファクトリを複数回呼び出すだけで型安全に分離でき、`eslint-plugin-react-hooks` v7（React Compiler ルール群）に完全準拠しています。
- **特定データフェッチライブラリ非依存 & 標準エラーデータ抽出（`extractTrpcClientErrorData`）**: TanStack Query 等の状態管理ライブラリへの依存を持たず、`@trpc/client` の `isTRPCClientError` と `@stardustsorcery/lib-trpc` の `isStandardTrpcErrorData` に委譲した `extractTrpcClientErrorData(error)` により、フォームバリデーション用の `errors?: readonly ValidationIssue[]` や `appCode`・`requestId`・`retryable` を型アサーションなしで安全に抽出できます。

## 責務境界（やること・やらないこと）

| やること（`vite-react-lib-trpc` の責務）                                                                    | やらないこと（他パッケージ・アプリ層の責務）                                                                 |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 既定 `batch: true`（`httpBatchLink`）および `x-request-id` 自動採番付きの `createWebTrpcClient` 提供        | `@stardustsorcery/lib-common`・`@stardustsorcery/lib-trpc`・`@trpc/client` の再エクスポート（`export *` 無） |
| React 18 / 19 互換・複数ルーター対応の `createTrpcClientContext<TRouter>()`（Provider & Hook）提供          | TanStack Query / SWR 等の特定キャッシュ・状態管理ライブラリへの強結合                                        |
| `extractTrpcClientErrorData(error)` による `@stardustsorcery/lib-trpc` `StandardTrpcErrorData` の型安全抽出 | ビルド済みライブラリ内部での `import.meta.env` や `process.env` の暗黙参照                                   |
| 既存 `x-request-id` ヘッダ優先および `Object.defineProperty` による `__proto__` 安全な送信ヘッダマージ      | フレームワーク非依存の契約ルーター定義・サーバー側エラーフォーマッタ（`lib-trpc` の責務）                    |

## インストール

```bash
pnpm add @stardustsorcery/vite-react-lib-trpc @stardustsorcery/lib-trpc @stardustsorcery/lib-common @trpc/client @trpc/server
```

Peer dependencies: `react`（`^18.0.0 || ^19.0.0`）, `@stardustsorcery/lib-common`（`^1.0.0`）, `@stardustsorcery/lib-trpc`（`^1.0.0`）, `@trpc/client`（`^11.29.0`）, `@trpc/server`（`^11.29.0`）

## クイックスタート（`createWebTrpcClient` & `createTrpcClientContext`）

`createTrpcClientContext<AppRouter>()` はコンポーネントのレンダー関数内ではなく **モジュールスコープで 1 度だけ呼び出し**（`react-hooks/static-components` 準拠）、返却された `TrpcClientProvider` と `useTrpcClient` をアプリケーション全体で共有します。

```tsx
import {StrictMode, useState, type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import type {ValidationIssue} from '@stardustsorcery/lib-common';
import {
  createTrpcClientContext,
  createWebTrpcClient,
  extractTrpcClientErrorData,
} from '@stardustsorcery/vite-react-lib-trpc';
import type {AppRouter} from './contracts/app-router.js';

// 1. モジュールスコープで型安全な Provider & Hook ペアを生成
export const {TrpcClientProvider, useTrpcClient} =
  createTrpcClientContext<AppRouter>({displayName: 'AppTrpc'});

// 2. ブラウザ向け tRPC クライアント生成（既定 batch: true / injectRequestId: true）
export const trpcClient = createWebTrpcClient<AppRouter>({
  url: `${import.meta.env.VITE_API_BASE_URL ?? ''}/trpc`,
});

// 3. コンポーネント内から useTrpcClient() と extractTrpcClientErrorData() を利用
export function CreateItemForm(): ReactNode {
  const trpc = useTrpcClient();
  const [name, setName] = useState('');
  const [issues, setIssues] = useState<readonly ValidationIssue[]>([]);

  const handleSubmit = async (): Promise<void> => {
    setIssues([]);
    try {
      await trpc.items.create.mutate({name});
      setName('');
    } catch (error: unknown) {
      const errorData = extractTrpcClientErrorData(error);
      if (errorData?.errors !== undefined) {
        setIssues(errorData.errors);
        return;
      }
      throw error;
    }
  };

  return (
    <div>
      <input value={name} onChange={e => setName(e.target.value)} />
      <button onClick={() => void handleSubmit()}>Create</button>
      {issues.map((issue, idx) => (
        <p key={idx}>
          {issue.path !== undefined ? `${issue.path}: ` : ''}
          {issue.message}
        </p>
      ))}
    </div>
  );
}

const container = document.getElementById('root');
if (container !== null) {
  createRoot(container).render(
    <StrictMode>
      <TrpcClientProvider client={trpcClient}>
        <CreateItemForm />
      </TrpcClientProvider>
    </StrictMode>,
  );
}
```

## 個別機能の詳細

### 1. ブラウザ向けクライアント生成（`createWebTrpcClient`）

- **URL モード（`WebTrpcClientUrlOptions<TRouter>`）**:
  - `url: string | URL`: 空文字・空白のみの文字列には起動時に fail-fast な `RangeError` を送出します。
  - `batch?: boolean | WebTrpcBatchOptions`: 既定 `true`（`httpBatchLink`）。バッチ通信を無効化する場合は `false`（`httpLink`）、URL 長や最大バッチ件数を制限する場合は `{ maxURLLength?, maxItems? }`（不正値には `RangeError`）を指定します。
  - `headers?: HTTPHeaders | ((ctx: WebTrpcClientHeaderContext) => HTTPHeaders | Promise<HTTPHeaders>)`: `httpBatchLink` / `httpLink` の差異を吸収した `{ readonly operations: readonly [Operation, ...Operation[]] }` を受け取れます。
  - `links?: readonly TRPCLink<TRouter>[]`: 終端 HTTP リンクの前段に挟むカスタムリンク配列。
  - ルーターの `transformer` 設定有無に応じた `@trpc/client` の型制約をコンパイル時にそのまま強制します。
- **カスタム終端リンクモード（`WebTrpcClientCustomLinksOptions<TRouter>`）**:
  - `{ url?: undefined; links: readonly [TRPCLink<TRouter>, ...TRPCLink<TRouter>[]] }` により、モックリンク・`splitLink`・WebSocket リンク等を自由に構成できます（空配列には `RangeError`）。

### 2. 相関 ID（`x-request-id`）自動付与仕様

- `injectRequestId`（既定 `true`）が有効な場合、各 HTTP リクエスト／バッチ送信時に `@stardustsorcery/lib-common` の `resolveRequestId(undefined, ...)` を呼び出して新しい相関 ID を生成し、`x-request-id`（`REQUEST_ID_HEADER`）ヘッダへ付与します。
- `generateRequestId?: () => string` を渡した場合は `lib-common` の相関 ID バリデーション（`isValidRequestId`）を通過した値のみが採用され、不正値返却時は安全な標準 UUID v4 へ自動フォールバックします。
- 呼び出し側の `headers` に大文字小文字を問わず非空の `x-request-id` が含まれている場合は常にその値を維持します。サードパーティ API への CORS プリフライトでカスタムヘッダを避けたい場合は `injectRequestId: false` を指定します。

### 3. マルチサービス対応 React Context ファクトリ（`createTrpcClientContext`）

- 単一フロントエンドから複数の tRPC バックエンドへ接続する場合、ルーター型ごとに独立した Context スイートを生成できます：
  - `const { TrpcClientProvider: CoreTrpcProvider, useTrpcClient: useCoreTrpc } = createTrpcClientContext<CoreRouter>({ displayName: 'CoreTrpc' });`
  - `const { TrpcClientProvider: AuthTrpcProvider, useTrpcClient: useAuthTrpc } = createTrpcClientContext<AuthRouter>({ displayName: 'AuthTrpc' });`
- 対応する `TrpcClientProvider` の外で `useTrpcClient()` を呼び出した場合は、対象 `displayName` を含む明確な `Error` を即座に送出します。

### 4. 標準エラーペイロード抽出（`extractTrpcClientErrorData`）

- サーバー側が [`@stardustsorcery/lib-trpc`](../lib-trpc/README.md) の `createTrpcErrorFormatter` を使用している場合、`extractTrpcClientErrorData(error)` によって `StandardTrpcErrorData`（`appCode`, `requestId`, `retryable`, `retryAfterSeconds`, `errors?: readonly ValidationIssue[]` 等）を構造検証付きで取得できます（非 tRPC 例外や非標準形状の場合は `undefined` を返します）。

## 主なエクスポート一覧

| シンボル                                                    | 用途                                                                                                       |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `createWebTrpcClient`                                       | 既定 `batch: true`（`httpBatchLink`）・`x-request-id` 自動採番付きの `TRPCClient<TRouter>` 生成関数        |
| `createTrpcClientContext`                                   | ルーター型に束縛された凍結 `{ TrpcClientProvider, useTrpcClient }` スイートを生成する純粋ファクトリ関数    |
| `extractTrpcClientErrorData`                                | `TRPCClientError` から `@stardustsorcery/lib-trpc` の `StandardTrpcErrorData` を安全に抽出するヘルパー関数 |
| `WebTrpcClientOptions` / `WebTrpcClientUrlOptions`          | `createWebTrpcClient` の設定型（URL モード）                                                               |
| `WebTrpcClientCustomLinksOptions`                           | `createWebTrpcClient` の設定型（カスタム終端 `links` モード）                                              |
| `WebTrpcBatchOptions` / `WebTrpcClientHeaderContext`        | バッチ上限設定型および `httpBatchLink` / `httpLink` 共通のヘッダ解決コンテキスト型                         |
| `CreateTrpcClientContextOptions` / `TrpcClientContextSuite` | `createTrpcClientContext` のオプション型（`displayName?`）および戻り値スイート型                           |
| `TrpcClientProviderProps`                                   | `TrpcClientProvider` コンポーネントの Props 型（`{ client, children }`）                                   |
