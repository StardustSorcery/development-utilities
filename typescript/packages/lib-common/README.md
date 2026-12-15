# `@stardustsorcery/lib-common`

ゼロ依存・フレームワーク非依存の TypeScript 共通ユーティリティパッケージです。Vite（フロントエンド）、NestJS、Domain / UseCase / Infra など、あらゆるアプリ・レイヤー・ライブラリから利用できます。

## インストール

```bash
pnpm add @stardustsorcery/lib-common
```

## 提供機能

### 共通エラークラス（`BaseError`）

HTTP / tRPC / gRPC などのプレゼンテーション層に依存しない汎用エラークラス群です。

- `BaseError`: `readonly retryable: boolean`（既定 `false`）、`errorOptions`（`cause` 等を `Error` へブリッジ）、`abstract override readonly name: string`（minify 後も維持される明示名の強制）、クロス realm 対応の `Symbol.for` ブランド（`isBaseError`）を備えた抽象基底エラー。
- `ResourceNotFoundError`: `BaseError` を継承し `retryable = false` に固定されたリソース不在エラー。

```ts
import {BaseError, ResourceNotFoundError} from '@stardustsorcery/lib-common';

class TemporaryUpstreamError extends BaseError {
  override readonly name = 'TemporaryUpstreamError';

  constructor(message: string, options?: ErrorOptions) {
    super(message, {errorOptions: options, retryable: true});
  }
}

throw new ResourceNotFoundError(`Task '${id}' was not found`);
throw new TemporaryUpstreamError('Upstream timed out', {cause});
```

### URL パス正規化（`normalizeUrlPath`）

エンドポイントやミドルウェアのマウントパス等を「先頭スラッシュあり・末尾スラッシュなし（ルート `'/'` を除く）」に正規化します。未指定・空白時は `defaultPath`（既定 `'/'`）へフォールバックします。

```ts
import {normalizeUrlPath} from '@stardustsorcery/lib-common';

normalizeUrlPath('api/trpc/', '/trpc'); // '/api/trpc'
normalizeUrlPath('   ', '/livez'); // '/livez'
normalizeUrlPath('/'); // '/'
```
