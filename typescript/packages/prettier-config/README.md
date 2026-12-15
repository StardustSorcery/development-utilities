# `@stardustsorcery/prettier-config`

Google TypeScript Style Guide に準拠した共有 Prettier 設定パッケージです。

## インストール

```bash
pnpm add -D @stardustsorcery/prettier-config prettier
```

Peer dependencies: `prettier`（`^3.0.0`）

## 使用方法

`package.json` に `"prettier"` フィールドを追加します：

```json
{
  "prettier": "@stardustsorcery/prettier-config"
}
```

設定を拡張・上書きしたい場合は `prettier.config.mjs` からインポートできます：

```js
import baseConfig from '@stardustsorcery/prettier-config';

/** @type {import('prettier').Config} */
export default {
  ...baseConfig,
};
```

## 主な設定値

- `printWidth`: `80`
- `tabWidth`: `2`（スペースインデント）
- `semi`: `true`
- `singleQuote`: `true`
- `trailingComma`: `'all'`
- `bracketSpacing`: `false`
- `arrowParens`: `'avoid'`
- `endOfLine`: `'lf'`
