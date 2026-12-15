# `@stardustsorcery/eslint-config`

TypeScript・NestJS・React・Vite プロジェクト向けの共有 ESLint Flat Config プリセットパッケージです。`typescript-eslint` の型情報付き厳格ルール（`strictTypeChecked` / `stylisticTypeChecked` + `projectService: true`）と `eslint-config-prettier` を統合しています。

## インストール

```bash
pnpm add -D @stardustsorcery/eslint-config eslint typescript
```

Peer dependencies: `eslint`（`^10.0.0`）, `typescript`（`>=5.8.0 <7.0.0`）

## 提供プリセット一覧

| エクスポートパス                            | シンボル          | 用途                                                                                                       |
| ------------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------- |
| `@stardustsorcery/eslint-config/base`       | `baseConfig`      | フレームワーク非依存の TypeScript 基本設定（`strictTypeChecked` + `stylisticTypeChecked` + Prettier 連携） |
| `@stardustsorcery/eslint-config/nestjs`     | `nestConfig`      | NestJS 向け設定（`baseConfig` + Node.js グローバル定義 + `@typescript-eslint/no-extraneous-class` 無効化） |
| `@stardustsorcery/eslint-config/react`      | `reactConfig`     | React 向け設定（`baseConfig` + ブラウザグローバル定義 + `eslint-plugin-react-hooks` 推奨ルール）           |
| `@stardustsorcery/eslint-config/vite-react` | `viteReactConfig` | Vite + React 向け設定（`reactConfig` + `eslint-plugin-react-refresh` Vite ルール）                         |

## 使用例

`eslint.config.mjs`:

```js
// @ts-check
import {nestConfig} from '@stardustsorcery/eslint-config/nestjs';

export default nestConfig;
```
