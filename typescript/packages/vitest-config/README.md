# `@stardustsorcery/vitest-config`

TypeScript・NestJS プロジェクト向けの共有 Vitest 設定プリセットパッケージです。グローバル汚染を防ぐ明示的インポート（`globals: false` 既定）を標準とし、NestJS プリセットでは `unplugin-swc` によるデコレータメタデータ変換（`decoratorMetadata` / `legacyDecorator` / `keepClassNames`）と `reflect-metadata` 自動プリロードを統合しています。

## インストール

フレームワーク非依存の TypeScript ライブラリ（`base` プリセット）の場合：

```bash
pnpm add -D @stardustsorcery/vitest-config vitest
```

NestJS パッケージ / アプリケーション（`nestjs` プリセット）の場合：

```bash
pnpm add -D @stardustsorcery/vitest-config vitest @swc/core reflect-metadata
```

Peer dependencies:

- 必須: `vitest`（`^5.0.0`）
- 任意（`@stardustsorcery/vitest-config/nestjs` 使用時）: `@swc/core`（`^1.15.0`）, `reflect-metadata`（`^0.2.0`）

## 提供プリセット一覧

| エクスポートパス                                                         | シンボル                 | 用途                                                                                                                         |
| ------------------------------------------------------------------------ | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `@stardustsorcery/vitest-config` / `@stardustsorcery/vitest-config/base` | `baseConfig` / `default` | Node.js 環境向け TypeScript 基本設定（`environment: 'node'`, `include: ['src/**/*.spec.ts']`, `passWithNoTests: true`）      |
| `@stardustsorcery/vitest-config/nestjs`                                  | `nestConfig` / `default` | NestJS 向け設定（`baseConfig` + `reflect-metadata` 自動読込 + `unplugin-swc` による `decoratorMetadata` / `keepClassNames`） |

## 使用例

### 標準 TypeScript パッケージ（`vitest.config.mjs`）

```js
// @ts-check
import {baseConfig} from '@stardustsorcery/vitest-config/base';

export default baseConfig;
```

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
