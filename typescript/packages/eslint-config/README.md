# `@stardustsorcery/eslint-config`

TypeScript・NestJS・React・Vite・Web Worker プロジェクト向けの共有 ESLint Flat Config プリセットパッケージです。`typescript-eslint` の型情報付き厳格ルール（`strictTypeChecked` / `stylisticTypeChecked` + `projectService: true`）と `eslint-config-prettier` を統合しています。

## インストール

```bash
pnpm add -D @stardustsorcery/eslint-config eslint typescript
```

Peer dependencies: `eslint`（`^10.0.0`）, `typescript`（`>=5.8.0 <7.0.0`）

## 提供プリセット一覧

| エクスポートパス                            | シンボル          | 用途                                                                                                                               |
| ------------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `@stardustsorcery/eslint-config/base`       | `baseConfig`      | フレームワーク非依存の TypeScript 基本設定（`strictTypeChecked` + `stylisticTypeChecked` + Prettier 連携）                         |
| `@stardustsorcery/eslint-config/nestjs`     | `nestConfig`      | NestJS 向け設定（`baseConfig` + Node.js グローバル定義 + `@typescript-eslint/no-extraneous-class` 無効化）                         |
| `@stardustsorcery/eslint-config/react`      | `reactConfig`     | React ライブラリ向け設定（`baseConfig` + ブラウザグローバル定義 + `eslint-plugin-react-hooks` 推奨ルール）                         |
| `@stardustsorcery/eslint-config/vite-react` | `viteReactConfig` | Vite + React アプリ向け設定（`.vite/**` 除外 + `reactConfig` + `react-refresh` Vite ルール + ルート設定ファイルのみ Node globals） |
| `@stardustsorcery/eslint-config/webworker`  | `webworkerConfig` | Service Worker / Web Worker 向け設定（`baseConfig` + `globals.worker` / `globals.serviceworker`）                                  |

## 使用例

### NestJS アプリケーション・パッケージ（`eslint.config.mjs`）

```js
// @ts-check
import {nestConfig} from '@stardustsorcery/eslint-config/nestjs';

export default nestConfig;
```

### Vite + React アプリケーション（`eslint.config.mjs`）

`src/**` 配下のフロントエンドコードは厳格にブラウザグローバルのみ（`process` 等の誤用を防止）に保ちつつ、`vite.config.mjs` / `vitest.config.mjs` / `eslint.config.mjs` などの設定ファイルに対してのみ Node.js グローバルを許可します。

```js
// @ts-check
import {viteReactConfig} from '@stardustsorcery/eslint-config/vite-react';

export default viteReactConfig;
```

### Service Worker / Web Worker パッケージ（`eslint.config.mjs`）

```js
// @ts-check
import {webworkerConfig} from '@stardustsorcery/eslint-config/webworker';

export default webworkerConfig;
```
