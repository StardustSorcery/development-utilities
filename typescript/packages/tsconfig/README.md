# `@stardustsorcery/tsconfig`

TypeScript プロジェクト全体で共有する基本 `tsconfig.json` / `tsconfig.build.json` プリセットパッケージです。厳格な型検査オプション（`strict`・`noUncheckedIndexedAccess`・`noImplicitOverride` 等）を共通基盤とし、TypeScript の `${configDir}` テンプレート変数を用いて標準ディレクトリ構成（`src/` -> `dist/`・テスト除外）をプリセット側で自動解決することで、各パッケージ・アプリケーションにおけるボイラープレート記述を排除します。

## インストール

```bash
pnpm add -D @stardustsorcery/tsconfig typescript
```

## 提供プリセット一覧

| エクスポートパス                               | 用途・対象環境                                                                                                                                                                                                 |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@stardustsorcery/tsconfig/base.json`          | ディレクトリ構成に依存しない厳格コンパイラ設定基底（`strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `isolatedModules` 等。ルート設定ファイルのみのパッケージ等にも利用可能）                       |
| `@stardustsorcery/tsconfig/library.json`       | `tsc` でビルドする Node.js / 汎用 ESM ライブラリ向け型検査設定（`ES2023`, `module: "nodenext"`, `verbatimModuleSyntax`, `.d.ts` / `declarationMap` / `sourceMap` 出力、`${configDir}/src` -> `dist`）          |
| `@stardustsorcery/tsconfig/library.build.json` | `library.json` を継承し、`*.spec.{ts,tsx}` / `*.test.{ts,tsx}` をビルド対象から除外する本番ビルド用プリセット                                                                                                  |
| `@stardustsorcery/tsconfig/nestjs.json`        | NestJS アプリケーション・ライブラリ向け型検査設定（`ES2023`, `module: "nodenext"`, `types: ["node"]`, デコレータメタデータ出力、`incremental: false`、`${configDir}/src` -> `${configDir}/dist`）              |
| `@stardustsorcery/tsconfig/nestjs.build.json`  | `nestjs.json` を継承し、`*.spec.{ts,tsx}` / `*.test.{ts,tsx}` をビルド対象から除外する本番ビルド用プリセット                                                                                                   |
| `@stardustsorcery/tsconfig/react.json`         | バンドラ前提の共有 React ライブラリ／UI コンポーネント向け設定（`ES2023` + `DOM`, `moduleResolution: "bundler"`, `jsx: "react-jsx"`, `.d.ts` / `declarationMap` / `sourceMap` 出力、`${configDir}/src`）       |
| `@stardustsorcery/tsconfig/react.build.json`   | `react.json` を継承し、`*.spec.{ts,tsx}` / `*.test.{ts,tsx}` を除外して `dist/` に `.js` + `.d.ts` を出力する本番ビルド用プリセット                                                                            |
| `@stardustsorcery/tsconfig/vite-react.json`    | Vite + React SPA アプリケーション向け設定（`react.json` 継承、`types: ["vite/client"]`、`declaration: false` / `declarationMap: false` / `sourceMap: false` / `noEmit: true`）                                 |
| `@stardustsorcery/tsconfig/vite-node.json`     | TypeScript 製の `vite.config.ts` やカスタムビルドスクリプト向けの Node.js + Bundler 解決プリセット（`ES2023`, `types: ["node"]`, `moduleResolution: "bundler"`, `noEmit: true`）                               |
| `@stardustsorcery/tsconfig/webworker.json`     | PWA Service Worker / Web Worker パッケージ向けプリセット（`lib: ["ES2023", "WebWorker"]`, `types: ["vite/client"]`, `moduleResolution: "bundler"`, `noEmit: true` — `DOM` の `Window` 型との衝突を安全に分離） |

## 使用例

### 汎用 ESM ライブラリ（`library.json` / `library.build.json`）

`rootDir`（`./src`）、`outDir`（`./dist`）、`include`（`src/**/*.ts`）、およびビルド時のテストファイル除外（`exclude`）はすべて `${configDir}` 経由で自動解決されるため、継承指定のみで完結します。

`tsconfig.json`（`tsc -p tsconfig.json --noEmit` 型検査・エディタ・ESLint 用）:

```json
{
  "extends": "@stardustsorcery/tsconfig/library.json"
}
```

`tsconfig.build.json`（`tsc -p tsconfig.build.json` 本番ビルド用）:

```json
{
  "extends": "@stardustsorcery/tsconfig/library.build.json"
}
```

### 共有 React UI / Hook ライブラリ（`react.json` / `react.build.json`）

Turborepo の `"dependsOn": ["^build"]` パイプライン配下で共有 React コンポーネント／Hook パッケージをビルドして `.js` と `.d.ts` を公開する場合も、1 行の設定のみで完結します。

`tsconfig.json`:

```json
{
  "extends": "@stardustsorcery/tsconfig/react.json"
}
```

`tsconfig.build.json`:

```json
{
  "extends": "@stardustsorcery/tsconfig/react.build.json"
}
```

> **`react.json` と `library.json` の使い分け基準**:
>
> - **バンドラ前提の共有 React UI / アプリ層パッケージ**: `moduleResolution: "bundler"` を備えた `react.json` / `react.build.json` を使用します。相対インポートに `.js` 拡張子を付与しておけば、出力される `dist/` は Node.js ESM とバンドラの双方から解決可能です。
> - **バンドラを介さない Node.js 直接実行（SSR `renderToStaticMarkup` 等）まで厳密検証するユニバーサル React ライブラリ**: `@stardustsorcery/vite-react-lib-common` や `@stardustsorcery/vite-react-lib-trpc` のように、`module: "nodenext"` / `moduleResolution: "nodenext"` ランタイム解決をコンパイル時に強制したい基盤パッケージでは、`library.json` を継承したうえで `"lib": ["ES2023", "DOM", "DOM.Iterable"]` と `"jsx": "react-jsx"` を指定します。

### Vite + React アプリケーション（`vite-react.json`）

標準構成ではルート設定ファイルを ESM `.mjs`（`vite.config.mjs`, `vitest.config.mjs`, `eslint.config.mjs`）に統一することで、`tsconfig.json` は以下の継承のみで `tsc -p tsconfig.json --noEmit` と ESLint `projectService: true` の双方が通過します。

```json
{
  "extends": "@stardustsorcery/tsconfig/vite-react.json"
}
```

TypeScript 製の `vite.config.ts` やビルドスクリプトを併用する場合は、`tsconfig.node.json` で `@stardustsorcery/tsconfig/vite-node.json` を継承して参照を分離できます。また、カスタム Service Worker コードを持つ場合は独立パッケージ（または分離 `tsconfig`）で `@stardustsorcery/tsconfig/webworker.json` を使用することで、`DOM`（`Window`）と `WebWorker`（`ServiceWorkerGlobalScope`）のグローバル型衝突を防げます。

### NestJS アプリケーション（`nestjs.json` / `nestjs.build.json`）

`tsconfig.json`:

```json
{
  "extends": "@stardustsorcery/tsconfig/nestjs.json"
}
```

`tsconfig.build.json`:

```json
{
  "extends": "@stardustsorcery/tsconfig/nestjs.build.json"
}
```

### パッケージ固有オプションを併用する場合（例: NestJS ライブラリでの `.d.ts` 出力）

`tsconfig.json` でパッケージ固有の `compilerOptions`（例: `declaration: true`）や `include` を追加している場合は、TypeScript の複数 `extends` 配列を用いてビルド設定へ引き継げます。

`tsconfig.json`:

```json
{
  "extends": "@stardustsorcery/tsconfig/nestjs.json",
  "compilerOptions": {
    "declaration": true,
    "declarationMap": true
  }
}
```

`tsconfig.build.json`:

```json
{
  "extends": ["@stardustsorcery/tsconfig/nestjs.build.json", "./tsconfig.json"]
}
```
