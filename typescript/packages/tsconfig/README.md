# `@stardustsorcery/tsconfig`

TypeScript プロジェクト全体で共有する基本 `tsconfig.json` プリセットパッケージです。厳格な型検査オプション（`strict`・`noUncheckedIndexedAccess`・`noImplicitOverride` 等）を共通基盤とし、実行環境・ビルド形態ごとの差分のみを各プリセットで定義します。

## インストール

```bash
pnpm add -D @stardustsorcery/tsconfig typescript
```

## 提供プリセット一覧

| エクスポートパス                            | 用途・対象環境                                                                                                                                      |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@stardustsorcery/tsconfig/base.json`       | 環境非依存の厳格コンパイラ設定基底（`strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `isolatedModules` 等）                              |
| `@stardustsorcery/tsconfig/library.json`    | `tsc` でビルドする Node.js / 汎用 ESM ライブラリ向け設定（`ES2023`, `module: "nodenext"`, `verbatimModuleSyntax`, `.d.ts` / `declarationMap` 出力） |
| `@stardustsorcery/tsconfig/nestjs.json`     | NestJS アプリケーション・ライブラリ向け設定（`ES2023`, `module: "nodenext"`, デコレータメタデータ出力、`incremental: false`）                       |
| `@stardustsorcery/tsconfig/react.json`      | バンドラ前提の React ライブラリ／コンポーネント向け設定（`ES2023` + `DOM`, `moduleResolution: "bundler"`, `jsx: "react-jsx"`）                      |
| `@stardustsorcery/tsconfig/vite-react.json` | Vite + React アプリケーション向け設定（`react.json` 継承、`vite/client` 型、`noEmit: true`）                                                        |

## 使用例

### 汎用 ESM ライブラリ（`library.json`）

```json
{
  "extends": "@stardustsorcery/tsconfig/library.json",
  "compilerOptions": {
    "rootDir": "./src",
    "outDir": "./dist"
  },
  "include": ["src/**/*.ts"]
}
```

### NestJS パッケージ／アプリケーション（`nestjs.json`）

```json
{
  "extends": "@stardustsorcery/tsconfig/nestjs.json",
  "compilerOptions": {
    "declaration": true,
    "declarationMap": true,
    "rootDir": "./src",
    "outDir": "./dist"
  },
  "include": ["src/**/*.ts"]
}
```
