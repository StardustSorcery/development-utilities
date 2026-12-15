# `@stardustsorcery/lib-common`

ゼロ依存・フレームワーク非依存の TypeScript 共通ユーティリティパッケージです。Vite（フロントエンド）、NestJS、Domain / UseCase / Infra など、あらゆるアプリ・レイヤー・ライブラリから利用できます。

## インストール

```bash
pnpm add @stardustsorcery/lib-common
```

## 提供機能

### 共通エラークラス（`BaseError`, `ResourceNotFoundError`, `isBaseError`）

HTTP / tRPC / gRPC などのプレゼンテーション層に依存しない汎用エラークラス群です。

- `BaseError`: `readonly retryable: boolean`（`options` 省略時は既定 `false`、`options: BaseErrorOptions` 指定時は明示必須）、`errorOptions?: ErrorOptions`（`cause` 等を標準 `Error` へブリッジ）、`abstract override readonly name: string`（minify 後も維持される文字列リテラル名の強制）、およびクロス realm（`node:vm` / `iframe` 等）・複数バージョン跨ぎに対応した `Symbol.for` ブランドを備えた抽象基底エラー。
- `ResourceNotFoundError`: `BaseError` を継承し `retryable = false` に固定されたリソース不在エラー（`message` 省略時は `'Resource not found'`、第 2 引数に `ErrorOptions` 指定可）。
- `isBaseError(error)`: 値が `BaseError`（別バンドル・別バージョン・別 realm のインスタンスを含む）かを判定する型ガード。

```ts
import {
  BaseError,
  ResourceNotFoundError,
  isBaseError,
} from '@stardustsorcery/lib-common';

class TemporaryUpstreamError extends BaseError {
  override readonly name = 'TemporaryUpstreamError';

  constructor(message: string, options?: ErrorOptions) {
    super(message, {errorOptions: options, retryable: true});
  }
}

export function toLogMetadata(error: unknown): {
  name: string;
  retryable: boolean;
} {
  if (isBaseError(error)) {
    return {name: error.name, retryable: error.retryable};
  }
  return {name: 'UnknownError', retryable: false};
}

const notFound = new ResourceNotFoundError("Task 'task-1' was not found");
const transient = new TemporaryUpstreamError('Upstream timed out', {
  cause: new Error('ETIMEDOUT'),
});
toLogMetadata(notFound); // { name: 'ResourceNotFoundError', retryable: false }
toLogMetadata(transient); // { name: 'TemporaryUpstreamError', retryable: true }
```

### URL パス正規化（`normalizeUrlPath`）

エンドポイントやミドルウェアのマウントパス等を「先頭スラッシュあり・末尾スラッシュなし（ルート `'/'` を除く）」に正規化します。未指定・空白時は `defaultPath`（既定 `'/'`）も同じ規則で正規化してフォールバックします。

```ts
import {normalizeUrlPath} from '@stardustsorcery/lib-common';

normalizeUrlPath('api/trpc/', '/trpc'); // '/api/trpc'
normalizeUrlPath('   ', '/livez'); // '/livez'
normalizeUrlPath('/'); // '/'
```

### エクスポート一覧

| シンボル                | 種別             | 用途                                                                                        |
| ----------------------- | ---------------- | ------------------------------------------------------------------------------------------- |
| `BaseError`             | 抽象クラス       | `retryable` フラグ・明示 `name`・クロス realm 対応ブランドを持つ抽象基底エラー              |
| `BaseErrorOptions`      | 型（`type`）     | `BaseError` コンストラクタオプション（`retryable: boolean` 必須、`errorOptions?` 任意）     |
| `isBaseError`           | 関数（型ガード） | 同一・異種 realm および複数バージョン間対応の `BaseError` インスタンス判定関数              |
| `ResourceNotFoundError` | クラス           | `retryable = false` 固定のリソース不在エラー（`new ResourceNotFoundError(msg?, options?)`） |
| `normalizeUrlPath`      | 関数             | URL / マウントパスを先頭スラッシュ付き・末尾スラッシュなし（`'/'` 除く）に正規化する関数    |
