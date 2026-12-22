# `@stardustsorcery/tsconfig`

TypeScript プロジェクト全体で共有する基本 `tsconfig.json` / `tsconfig.build.json` プリセットパッケージです。厳格な型検査オプション（`strict`・`noUncheckedIndexedAccess`・`noImplicitOverride` 等）を共通基盤とし、TypeScript の `${configDir}` テンプレート変数を用いて標準ディレクトリ構成（`src/` -> `dist/`・テスト除外）をプリセット側で自動解決することで、各パッケージ・アプリケーションにおけるボイラープレート記述を排除します。

## インストール

```bash
pnpm add -D @stardustsorcery/tsconfig typescript
```

## 提供プリセット一覧

| エクスポートパス                               | 用途・対象環境                                                                                                                                                                                       |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@stardustsorcery/tsconfig/base.json`          | ディレクトリ構成に依存しない厳格コンパイラ設定基底（`strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `isolatedModules` 等。ルート設定ファイルのみのパッケージ等にも利用可能）             |
| `@stardustsorcery/tsconfig/library.json`       | `tsc` でビルドする Node.js / 汎用 ESM ライブラリ向け型検査設定（`ES2023`, `module: "nodenext"`, `verbatimModuleSyntax`, `.d.ts` / `declarationMap` 出力、`${configDir}/src` -> `${configDir}/dist`） |
| `@stardustsorcery/tsconfig/library.build.json` | `library.json` を継承し、`*.spec.{ts,tsx}` / `*.test.{ts,tsx}` をビルド対象から除外する本番ビルド用プリセット                                                                                        |
| `@stardustsorcery/tsconfig/nestjs.json`        | NestJS アプリケーション・ライブラリ向け型検査設定（`ES2023`, `module: "nodenext"`, `types: ["node"]`, デコレータメタデータ出力、`incremental: false`、`${configDir}/src` -> `${configDir}/dist`）    |
| `@stardustsorcery/tsconfig/nestjs.build.json`  | `nestjs.json` を継承し、`*.spec.{ts,tsx}` / `*.test.{ts,tsx}` をビルド対象から除外する本番ビルド用プリセット                                                                                         |
| `@stardustsorcery/tsconfig/react.json`         | バンドラ前提の React ライブラリ／コンポーネント向け型検査設定（`ES2023` + `DOM`, `moduleResolution: "bundler"`, `jsx: "react-jsx"`, `${configDir}/src/**/*.{ts,tsx}`）                               |
| `@stardustsorcery/tsconfig/react.build.json`   | `react.json` を継承し、`*.spec.{ts,tsx}` / `*.test.{ts,tsx}` を除外する本番ビルド用プリセット                                                                                                        |
| `@stardustsorcery/tsconfig/vite-react.json`    | Vite + React アプリケーション向け設定（`react.json` 継承、`types: ["vite/client"]`、`noEmit: true`）                                                                                                 |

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

### Vite + React アプリケーション（`vite-react.json`）

```json
{
  "extends": "@stardustsorcery/tsconfig/vite-react.json"
}
```
