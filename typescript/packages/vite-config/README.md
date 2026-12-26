# `@stardustsorcery/vite-config`

Vite + React SPA アプリケーション向けの共有 Vite 設定プリセットパッケージです。`@vitejs/plugin-react`・`envPrefix: ['VITE_']`・`build.target: 'es2023'`・ソースマップ出力・起動時 fail-fast 検証付きのローカル開発リバースプロキシ（`devProxy`）を標準化し、4 行の `vite.config.mjs` によるゼロ・ボイラープレート構成を提供します。

## インストール

```bash
pnpm add -D @stardustsorcery/vite-config vite
```

Peer dependencies: `vite`（`^8.0.0`）

## 提供プリセット・ヘルパー一覧

| エクスポートパス                                                                                                  | シンボル                          | 用途                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `@stardustsorcery/vite-config` / `@stardustsorcery/vite-config/vite-react` / `@stardustsorcery/vite-config/react` | `viteReactConfig` / `default`     | カスタマイズ不要な Vite + React SPA 向け既定プリセット（`VITE_` プレフィックス固定・`es2023` `dist/` 出力） |
| 同上                                                                                                              | `defineViteReactConfig(options?)` | `port`・`base`・`devProxy`・追加 `plugins`・`overrides`（`mergeConfig`）を型安全に合成する設定ファクトリ    |

## 使用例

### 標準 Vite + React SPA（`vite.config.mjs` — 4 行）

```js
// @ts-check
import {viteReactConfig} from '@stardustsorcery/vite-config/vite-react';

export default viteReactConfig;
```

### ローカル API / Auth リバースプロキシやポートを指定する場合（`defineViteReactConfig`）

`devProxy` に指定したパスプレフィックス（先頭 `/` 必須）とターゲット URL（`http:` / `https:` / `ws:` / `wss:`）は設定ロード時に検証（不正時は `RangeError`）され、`server.proxy` と `preview.proxy` の双方へ自動展開されます。

```js
// @ts-check
import {defineViteReactConfig} from '@stardustsorcery/vite-config/vite-react';

export default defineViteReactConfig({
  port: 5173,
  devProxy: {
    '/trpc': process.env.VITE_DEV_API_TARGET ?? 'http://127.0.0.1:3000',
    '/__/auth': process.env.VITE_DEV_AUTH_TARGET ?? 'http://127.0.0.1:9099',
  },
});
```

## `defineViteReactConfig(options)` オプション一覧

| プロパティ  | 型                                                 | 既定値 | 説明                                                                                                          |
| ----------- | -------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------- |
| `port`      | `number`                                           | `5173` | `vite` 開発サーバーおよび `vite preview` のポート番号                                                         |
| `base`      | `string`                                           | `'/'`  | 静的アセットの公開ベースパス                                                                                  |
| `devProxy`  | `Readonly<Record<string, string \| ProxyOptions>>` | なし   | `server.proxy` と `preview.proxy` へ同時適用されるリバースプロキシ定義（文字列指定時は `changeOrigin: true`） |
| `react`     | `ReactPluginOptions`                               | なし   | `@vitejs/plugin-react` へそのまま転送するプラグインオプション                                                 |
| `plugins`   | `readonly PluginOption[]`                          | `[]`   | `@vitejs/plugin-react` の後段に追加する Vite プラグイン配列                                                   |
| `overrides` | `UserConfig`                                       | なし   | Vite の `mergeConfig` でプリセット設定へディープマージする追加設定                                            |
