# `@stardustsorcery/lib-common`

ゼロ依存・フレームワーク非依存・ランタイム非依存（ブラウザ / Vite・Edge / Workers・Node.js・NestJS・Domain / UseCase / Infra）の TypeScript 共通基盤パッケージです。

- **やること**: プロトコル非依存のセマンティックエラー階層（12 カテゴリ・機械可読エラーコード・外部公開境界 `expose` / `publicMessage`・構造化バリデーション `ValidationIssue`・リトライ制御）、リクエスト相関 ID（`x-request-id`）の検証・サニタイズ・生成プリミティブ、W3C Trace Context `traceparent` ヘッダパーサ（`parseW3cTraceparent`）、URL パス正規化・静的マウントパス検証・安全な pathname 抽出（`normalizeUrlPath`, `resolveStaticUrlPath`, `extractUrlPathname`）、ユニバーサル構造化ロギング基盤（OpenTelemetry Logs Data Model 準拠 NDJSON / ローカル `console` / Web フロントエンド `console` 出力）。
- **やらないこと**: HTTP ステータス番号や RFC 9457 レスポンス形状、HTTP フレーミングエラー（413 / 415 等）、tRPC エラーコード、NestJS / Express 型、`node:async_hooks`（`AsyncLocalStorage` は `@stardustsorcery/nestjs-lib-common` の責務）、`process.env` 暗黙参照や OTLP ネットワーク送信・非同期バッチ・ファイルローテーション（OTel Collector / Fluent Bit / クラウドエージェント等のインフラコレクタの責務）、特定バリデーション・テレメトリライブラリ（`zod`, `@opentelemetry/*` 等）へのランタイム依存。

## インストール

```bash
pnpm add @stardustsorcery/lib-common
```

本パッケージは Clean Architecture 準拠の 5 カテゴリ（4 レイヤー）命名体系のベース層（L1 `lib-common`）であり、`domain` 層を含むあらゆるレイヤーおよび下流パッケージ（`peerDependencies` 経由、上流シンボルの `export *` 再エクスポートなし）から直接インストール・import します。

各フレームワーク固有のロギング DI / Context 統合や環境変数解決境界を利用する場合は、本パッケージと併せて対応する `{framework}-lib-common` アダプタを導入してください：

- **NestJS アプリケーション（`usecase` / `infra` 安全な `AsyncLocalStorage` 相関コンテキスト・DI ロギング・`LoggerService` ブリッジ・`process.env` 境界）**: [`@stardustsorcery/nestjs-lib-common`](../nestjs-lib-common/README.md)
- **Vite + React アプリケーション（`LoggerProvider` / `useLogger`・`ErrorBoundary` / `createRoot` 補助・`import.meta.env` 境界）**: [`@stardustsorcery/vite-react-lib-common`](../vite-react-lib-common/README.md)

## 提供機能

### 1. セマンティックエラー階層（`BaseError`, `ErrorCategory`, 12 標準具象エラー群）

UseCase / Domain / Infra 層が HTTP や tRPC の詳細を知ることなく例外を表現し、プレゼンテーション層（`@stardustsorcery/nestjs-lib-rest` / `@stardustsorcery/lib-trpc` / `@stardustsorcery/nestjs-lib-trpc/server`）で個別の `try/catch` なしに自動変換するためのエラーモデルです。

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

### 3. リクエスト相関 ID & W3C Trace Context プリミティブ（`REQUEST_ID_HEADER`, `TRACEPARENT_HEADER`, `RequestContext`, `sanitizeRequestId`, `resolveRequestId`, `parseW3cTraceparent`）

ヘッダインジェクション（CRLF）・ログインジェクション（制御文字 / ANSI エスケープ）・過大長文字列を防ぐ厳格な相関 ID 検証（`^[A-Za-z0-9._:-]{1,128}$`）、Web 標準 `globalThis.crypto.randomUUID()` ベースのフォールバック生成、および W3C Trace Context Level 1 準拠の `traceparent` ヘッダパーサ（不正形式・全ゼロ `traceId` / `spanId`・バージョン `ff` を安全に棄却して `TraceContext | undefined` を返す `parseW3cTraceparent`）を提供します。`RequestContext` は `{ readonly requestId: string; readonly trace?: TraceContext }` を保持します。

```ts
import {
  parseW3cTraceparent,
  resolveRequestId,
  sanitizeRequestId,
} from '@stardustsorcery/lib-common';

sanitizeRequestId('  req-42  '); // 'req-42'
sanitizeRequestId('bad\r\nSet-Cookie: x=1'); // undefined
resolveRequestId(undefined); // UUID v4
parseW3cTraceparent('00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01');
// { traceId: '4bf92f3577b34da6a3ce929d0e0e4736', spanId: '00f067aa0ba902b7', traceFlags: 1 }
```

### 4. URL パス正規化・静的マウントパス検証と pathname 抽出（`normalizeUrlPath`, `resolveStaticUrlPath`, `extractUrlPathname`）

- `normalizeUrlPath(path?, defaultPath?)`: 静的マウントパスを「重複スラッシュ圧縮・先頭スラッシュあり・末尾スラッシュなし（`'/'` を除く）」に正規化し、`?`・`#`・`\`・内部空白・ASCII 制御文字を含む不正入力には `RangeError` を送出します。
- `resolveStaticUrlPath(rawPath, defaultPath, optionName, options?)`: `normalizeUrlPath` に加え、ルート `'/'` 禁止（`allowRoot: false` 既定）や動的ルートパラメータ記号（`:`, `*`）の禁止（`allowRouteParams: false` 既定）を検証する共通ヘルパーです。
- `extractUrlPathname(rawUrl)`: 未信頼のリクエスト URL から制御文字・`?query`・`#fragment` を除去し、重複スラッシュを圧縮した安全な pathname（既定 `'/'`）を抽出します。

### 5. ユニバーサル構造化ロギング基盤（`createLogger`, `createOtelJsonSink`, `createLocalConsoleSink`, `createWebConsoleSink`）

Node.js / NestJS・Edge / Workers・ブラウザ / Vite・Domain / UseCase 層のすべてで単一の `Logger` 契約を共有する、ゼロ依存・ランタイム非依存の構造化ロギング基盤です。

- **DRY 単一コアパイプライン（`buildLogRecord`, `serializeError`, `normalizeLogAttributes`）**: レベル閾値の早期判定（`isLogLevelEnabled` により無効レベル時は時刻取得・コンテキスト解決・属性正規化を実行せず即座にスキップ）、属性マージ（優先度: `context().attributes` < `child()` の `bindings` < 呼び出し時 `attributes`）、W3C Trace Context（`traceId` / `spanId` / `traceFlags`）の検証（`isValidTraceId`, `isValidSpanId`, `isValidTraceFlags`）とトップレベル昇格、`{error}` 予約キーによる例外の構造化シリアライズ（`BaseError` の `code` / `category` / `retryable` 自動抽出・深さ上限付き `cause` 連鎖・クロス realm 判定）、循環参照（`'[Circular]'`）・`BigInt`・`Date` 等を含む `JSON.stringify` 非例外保証の正規化をコアで 1 度だけ実行し、各 `LogSink` は最終表現の整形・出力のみを担います。
- **YAGNI と明示的 `preset` 選択（`process.env` / `node:*` 非結合）**: `process.env`（`NODE_ENV`, `LOG_LEVEL` 等）の暗黙参照、`node:async_hooks`、ANSI カラーコード、`%s` 文字列補間、OTLP ネットワーク送信・非同期バッチを排し、コンポジションルートから `preset: 'local' | 'server' | 'web'`（既定 `'server'`）と `level: 'debug' | 'info' | 'warn' | 'error' | 'silent'`（既定 `'info'`、不正値は `RangeError`）または任意の `sink: LogSink`（テスト・無効化用の `NOOP_LOGGER` / `noopSink` 含む）を明示指定します。`globalThis.console` への構造的ディスパッチ（`ConsoleLike` + `.apply` による `this` 束縛保持）により、`lib: ["ES2023"]` / `types: []` ビルド環境やブラウザ DOM `Console` でも安全に動作します。
- **フレームワーク別ロギングアダプタとの明確な責務分離（`peerDependencies` 連携・再エクスポートなし）**: Node.js `process.env` 解決境界や NestJS `LoggerService` / DI 統合は [`@stardustsorcery/nestjs-lib-common`](../nestjs-lib-common/README.md) が、Vite `import.meta.env` 解決境界や React `LoggerProvider` / `useLogger` / `ErrorBoundary`・`createRoot` エラーハンドラ補助は [`@stardustsorcery/vite-react-lib-common`](../vite-react-lib-common/README.md) がそれぞれ本パッケージを `peerDependencies` として参照する薄いアダプタとして担います（`export *` による上流シンボルの再エクスポートは行わず、`createLogger`・`NOOP_LOGGER`・エラー階層等は常に本パッケージから直接 import します）。

#### プリセットとビルトインシンク一覧

| `preset`           | シンク生成関数（オプション）                                | 純粋整形ヘルパー                        | 主な実行環境 / 出力形式                                                                                                                                                                                                                                                                       |
| ------------------ | ----------------------------------------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `'server'`（既定） | `createOtelJsonSink(options?: OtelJsonSinkOptions)`         | `toOtelLogRecord`, `formatOtelJsonLine` | **サーバー / Edge / コンテナ**: **OpenTelemetry Logs Data Model** 準拠の厳格な 1 行 NDJSON（RFC 3339 `timestamp`, `severityNumber` `5`/`9`/`13`/`17`, `severityText`, `body`, `attributes` + `exception.*`, `resource`, W3C `traceId`/`spanId`/`traceFlags`, `\u2028`/`\u2029` エスケープ済） |
| `'local'`          | `createLocalConsoleSink(options?: LocalConsoleSinkOptions)` | `formatLocalConsoleLine`                | **ローカル開発 CLI**: `<ISO時刻> <LEVEL> <制御文字エスケープ済単一行メッセージ>[ <JSONコンテキスト>]` + 改行スタックトレース（`Caused by:` 連鎖含む）。ログインジェクション防止・ANSI コードなし（`LocalConsoleSinkOptions` は `{console?}` のみ）・空コンテキスト時の `{}` 省略              |
| `'web'`            | `createWebConsoleSink(options?: WebConsoleSinkOptions)`     | `formatWebConsoleArgs`                  | **ブラウザ / Vite フロントエンド**: 冗長な時刻文字列を省き、DevTools のオブジェクトツリー展開を活かせる `console[level](message)`（付加情報なし時 1 引数）または `console[level](message, payload)`（凍結プレーンオブジェクト第 2 引数）で出力                                                |

#### 実行環境別の利用例

```ts
import {
  createLogger,
  createOtelJsonSink,
  NOOP_LOGGER,
  UpstreamError,
} from '@stardustsorcery/lib-common';

// 1. サーバー実行（preset: 'server' / OpenTelemetry Logs Data Model NDJSON）
// AsyncLocalStorage 等（nestjs-lib-common 等）の動的相関 ID・W3C トレースは context フックで疎結合に注入
const serverLogger = createLogger({
  preset: 'server',
  level: 'info',
  resource: {'service.name': 'example-api', 'service.version': '1.0.0'},
  context: () => ({
    attributes: {requestId: 'req-42'},
    trace: {
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      spanId: '00f067aa0ba902b7',
      traceFlags: 1,
    },
  }),
});

// child() でイミュータブルな属性バインディングを持つ子ロガーを派生
const cacheLogger = serverLogger.child({component: 'cache'});

// {error} 予約キーで BaseError / Error（cause 連鎖含む）を構造化出力
// OTel シンクでは attributes に exception.type / exception.message / exception.stacktrace を自動設定
const error = new UpstreamError('Redis 10.0.1.9:6379 ETIMEDOUT', {
  cause: new Error('ETIMEDOUT'),
});
cacheLogger.error('Cache lookup failed', {key: 'task:1', error});
// => 1 行 NDJSON 出力（severityNumber: 17, severityText: 'ERROR', body: 'Cache lookup failed',
//    attributes: {'exception.type': 'UpstreamError', 'exception.message': '...', 'exception.stacktrace': '...',
//                 requestId: 'req-42', component: 'cache', key: 'task:1'},
//    resource: {'service.name': 'example-api', 'service.version': '1.0.0'},
//    traceId: '4bf92f3577b34da6a3ce929d0e0e4736', spanId: '00f067aa0ba902b7', traceFlags: 1）

// カスタム出力先が必要な場合は createOtelJsonSink({write}) を sink に注入可能
const customSinkLogger = createLogger({
  sink: createOtelJsonSink({
    resource: {'service.name': 'batch-worker'},
    write: jsonLine => {
      void jsonLine;
    },
  }),
});
customSinkLogger.info('Batch started', {jobId: 'job-1'});

// 2. ローカル開発実行（preset: 'local' / 人間可読単一行 + 改行スタックトレース）
const localLogger = createLogger({preset: 'local', level: 'debug'});
localLogger.debug('Query executed', {durationMs: 12});
// => 2026-12-16T06:20:49.123Z DEBUG Query executed {"durationMs":12}

// 3. Web フロントエンド実行（preset: 'web' / DevTools 構造化オブジェクト展開）
// ※ Vite + React アプリでは createWebLogger / LoggerProvider / useLogger / ErrorBoundary 補助を備えた
//   @stardustsorcery/vite-react-lib-common の利用を推奨します
const webLogger = createLogger({
  preset: 'web',
  level: 'debug',
  bindings: {feature: 'checkout'},
});

const checkoutLogger = webLogger.child({component: 'CheckoutForm'});
checkoutLogger.warn('Retrying payment request', {attempt: 2});
// => console.warn('Retrying payment request', {feature: 'checkout', component: 'CheckoutForm', attempt: 2})

// 4. 単体テスト等でのログ出力無効化
NOOP_LOGGER.info('Suppressed in unit tests');
```
