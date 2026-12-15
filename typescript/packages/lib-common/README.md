# `@stardustsorcery/lib-common`

ゼロ依存・フレームワーク非依存・ランタイム非依存（ブラウザ / Vite・Edge / Workers・Node.js・NestJS・Domain / UseCase / Infra）の TypeScript 共通基盤パッケージです。

- **やること**: プロトコル非依存のセマンティックエラー階層（12 カテゴリ・機械可読エラーコード・外部公開境界 `expose` / `publicMessage`・構造化バリデーション `ValidationIssue`・リトライ制御）、リクエスト相関 ID（`x-request-id`）の検証・サニタイズ・生成プリミティブ、URL パス正規化・安全な pathname 抽出。
- **やらないこと**: HTTP ステータス番号や RFC 9457 レスポンス形状、HTTP フレーミングエラー（413 / 415 等）、tRPC エラーコード、NestJS / Express 型、`node:async_hooks`（`AsyncLocalStorage` は `@stardustsorcery/nestjs-lib-appcore` の責務）、特定バリデーションライブラリ（`zod` 等）へのランタイム依存。

## インストール

```bash
pnpm add @stardustsorcery/lib-common
```

## 提供機能

### 1. セマンティックエラー階層（`BaseError`, `ErrorCategory`, 12 標準具象エラー群）

UseCase / Domain / Infra 層が HTTP や tRPC の詳細を知ることなく例外を表現し、プレゼンテーション層（`@stardustsorcery/nestjs-lib-appcore-rest` / `@stardustsorcery/lib-trpc` / `@stardustsorcery/nestjs-lib-appcore-trpc`）で個別の `try/catch` なしに自動変換するためのエラーモデルです。

- **`BaseError`**:
  - `category: ErrorCategory`（省略時は fail-closed な `'INTERNAL'`）
  - `code: string`（安定した機械可読エラーコード。例: `'RESOURCE_NOT_FOUND'`, `'DUPLICATE_TASK_TITLE'`）
  - `retryable: boolean`（再試行可否フラグ）
  - `expose: boolean` & `publicMessage: string`（4xx 系は既定 `expose: true`、5xx / 内部障害系は既定 `expose: false` で外部向けメッセージを自動マスクしつつ、サーバーログ用の `error.message` / `error.cause` を保持）
  - `issues?: readonly ValidationIssue[]`（イミュータブル凍結配列）/ `retryAfterSeconds?: number`
  - クロス realm（`node:vm` / `iframe`）・複数バンドル間対応の非列挙 `Symbol.for` ブランドおよび `isBaseError(error)` 型ガード

```ts
import {
  ConflictError,
  ResourceNotFoundError,
  UpstreamError,
} from '@stardustsorcery/lib-common';

export class DuplicateTaskTitleError extends ConflictError {
  override readonly name = 'DuplicateTaskTitleError';

  constructor(title: string, options?: ErrorOptions) {
    super(`A task with title '${title}' already exists`, {
      code: 'DUPLICATE_TASK_TITLE',
      cause: options?.cause,
    });
  }
}

const notFound = new ResourceNotFoundError('Task', 'task-1');
// notFound.category === 'NOT_FOUND', notFound.expose === true

const upstream = new UpstreamError('Redis 10.0.1.9:6379 ETIMEDOUT', {
  cause: new Error('ETIMEDOUT'),
});
// upstream.category === 'UPSTREAM', upstream.expose === false
// upstream.publicMessage === 'Upstream service error'
```

#### 標準エラーカテゴリと具象クラス一覧

| `ErrorCategory`         | 具象クラス                | 既定 `code`               | 既定 `retryable` | 既定 `expose` |
| ----------------------- | ------------------------- | ------------------------- | ---------------- | ------------- |
| `'VALIDATION'`          | `ValidationError`         | `'VALIDATION_FAILED'`     | `false`          | `true`        |
| `'UNPROCESSABLE'`       | `UnprocessableError`      | `'UNPROCESSABLE_CONTENT'` | `false`          | `true`        |
| `'UNAUTHORIZED'`        | `UnauthorizedError`       | `'UNAUTHORIZED'`          | `false`          | `true`        |
| `'FORBIDDEN'`           | `ForbiddenError`          | `'FORBIDDEN'`             | `false`          | `true`        |
| `'NOT_FOUND'`           | `ResourceNotFoundError`   | `'RESOURCE_NOT_FOUND'`    | `false`          | `true`        |
| `'CONFLICT'`            | `ConflictError`           | `'CONFLICT'`              | `false`          | `true`        |
| `'PRECONDITION_FAILED'` | `PreconditionFailedError` | `'PRECONDITION_FAILED'`   | `false`          | `true`        |
| `'RATE_LIMITED'`        | `RateLimitError`          | `'RATE_LIMITED'`          | `true`           | `true`        |
| `'TIMEOUT'`             | `TimeoutError`            | `'TIMEOUT'`               | `true`           | `false`       |
| `'UPSTREAM'`            | `UpstreamError`           | `'UPSTREAM_ERROR'`        | `true`           | `false`       |
| `'UNAVAILABLE'`         | `ServiceUnavailableError` | `'SERVICE_UNAVAILABLE'`   | `true`           | `false`       |
| `'INTERNAL'`            | `InternalError`           | `'INTERNAL_ERROR'`        | `false`          | `false`       |

### 2. バリデーションエラー正規化（`ValidationIssue`, `formatValidationPath`, `extractValidationIssues`）

Zod や Standard Schema v1 準拠バリデータの内部 AST コードにクライアントを結合させず、`{ readonly path?: string; readonly message: string }` 配列へゼロ依存で正規化します（空文字列キー `[""]` も `path: ""` として保持し、ルート要素 `[]` のみ `path` を省略）。

### 3. リクエスト相関 ID プリミティブ（`REQUEST_ID_HEADER`, `RequestContext`, `sanitizeRequestId`, `resolveRequestId`）

ヘッダインジェクション（CRLF）・ログインジェクション（制御文字 / ANSI エスケープ）・過大長文字列を防ぐ厳格な相関 ID 検証（`^[A-Za-z0-9._:-]{1,128}$`）と Web 標準 `globalThis.crypto.randomUUID()` ベースのフォールバック生成を提供します。

```ts
import {resolveRequestId, sanitizeRequestId} from '@stardustsorcery/lib-common';

sanitizeRequestId('  req-42  '); // 'req-42'
sanitizeRequestId('bad\r\nSet-Cookie: x=1'); // undefined
resolveRequestId(undefined); // UUID v4
```

### 4. URL パス正規化と pathname 抽出（`normalizeUrlPath`, `extractUrlPathname`）

- `normalizeUrlPath(path?, defaultPath?)`: 静的マウントパスを「重複スラッシュ圧縮・先頭スラッシュあり・末尾スラッシュなし（`'/'` を除く）」に正規化し、`?`・`#`・`\`・内部空白・ASCII 制御文字を含む不正入力には `RangeError` を送出します。
- `extractUrlPathname(rawUrl)`: 未信頼のリクエスト URL から制御文字・`?query`・`#fragment` を除去し、重複スラッシュを圧縮した安全な pathname（既定 `'/'`）を抽出します。
