# `@stardustsorcery/vitest-config`

TypeScript・React・Vite・NestJS プロジェクト向けの共有 Vitest 設定プリセットパッケージです。グローバル汚染を防ぐ明示的インポート（`globals: false` 既定）を標準とし、React / Vite プリセットでは `jsdom` 環境・`@vitejs/plugin-react`・Testing Library の自動 `cleanup()` および `jest-dom` マッチャ拡張を、NestJS プリセットでは `unplugin-swc` デコレータメタデータ変換と `reflect-metadata` 自動プリロードを統合しています。

## インストール

フレームワーク非依存の TypeScript ライブラリ（`base` プリセット）の場合：

```bash
pnpm add -D @stardustsorcery/vitest-config vitest
```

React ライブラリ / Vite + React アプリケーション（`react` / `vite-react` プリセット）の場合：

```bash
pnpm add -D @stardustsorcery/vitest-config vitest jsdom @testing-library/react @testing-library/dom @testing-library/jest-dom
```

NestJS パッケージ / アプリケーション（`nestjs` プリセット）の場合：

```bash
pnpm add -D @stardustsorcery/vitest-config vitest @swc/core reflect-metadata
```

Peer dependencies:

- 必須: `vitest`（`^5.0.0`）
- 任意（`react` / `vite-react` 使用時）: `jsdom`（`^26.0.0 || ... || ^31.0.0`）, `@testing-library/react`（`^16.0.0`）, `@testing-library/jest-dom`（`^6.6.0 || ^7.0.0 || ^8.0.0`）
- 任意（`nestjs` 使用時）: `@swc/core`（`^1.15.0`）, `reflect-metadata`（`^0.2.0`）

## 提供プリセット一覧

| エクスポートパス                                                         | シンボル                      | 用途                                                                                                                                           |
| ------------------------------------------------------------------------ | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `@stardustsorcery/vitest-config` / `@stardustsorcery/vitest-config/base` | `baseConfig` / `default`      | Node.js 環境向け TypeScript 基本設定（`environment: 'node'`, `include: ['src/**/*.spec.ts']`, `passWithNoTests: true`）                        |
| `@stardustsorcery/vitest-config/react`                                   | `reactConfig` / `default`     | React ライブラリ向け設定（`@vitejs/plugin-react`, `environment: 'jsdom'`, `include: ['src/**/*.spec.{ts,tsx}']`, `setup-react.js`）            |
| `@stardustsorcery/vitest-config/vite-react`                              | `viteReactConfig` / `default` | Vite + React アプリ向け設定（`reactConfig` 相当。`globals: false` のまま Testing Library `cleanup()` と `jest-dom/vitest` を自動セットアップ） |
| `@stardustsorcery/vitest-config/nestjs`                                  | `nestConfig` / `default`      | NestJS 向け設定（`baseConfig` + `reflect-metadata` 自動読込 + `unplugin-swc` による `decoratorMetadata` / `keepClassNames`）                   |

## 使用例

### 標準 TypeScript パッケージ（`vitest.config.mjs`）

```js
// @ts-check
import {baseConfig} from '@stardustsorcery/vitest-config/base';

export default baseConfig;
```

### Vite + React アプリケーション（`vitest.config.mjs`）

```js
// @ts-check
import {viteReactConfig} from '@stardustsorcery/vitest-config/vite-react';

export default viteReactConfig;
```

`setup-react.js` は実行時に `@testing-library/react` が存在すれば `afterEach(() => cleanup())` を自動登録し、`@testing-library/jest-dom` が存在すれば `@testing-library/jest-dom/vitest` を自動ロードします（未インストールの任意 peer のみ安全にスキップし、初期化失敗等の実エラーは fail-fast に再送出します）。TypeScript 上で `toBeInTheDocument()` 等の型拡張を利用する場合は、テストファイルまたはテストヘルパー内で `import '@testing-library/jest-dom/vitest';` を記述してください。

### NestJS パッケージ・アプリケーション（`vitest.config.mjs`）

```js
// @ts-check
import {nestConfig} from '@stardustsorcery/vitest-config/nestjs';

export default nestConfig;
```

### 設定の拡張（`mergeConfig`）

```js
// @ts-check
import {nestConfig} from '@stardustsorcery/vitest-config/nestjs';
import {defineConfig, mergeConfig} from 'vitest/config';

export default mergeConfig(
  nestConfig,
  defineConfig({
    test: {
      testTimeout: 15_000,
    },
  }),
);
```
