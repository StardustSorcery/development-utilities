# `@stardustsorcery/nestjs-lib-common`

Clean Architecture 準拠の 5 カテゴリ（4 レイヤー）命名体系の **L2 `{framework}-lib-common`** に位置づく、**`usecase` 層および `infra` 層から安全に参照可能な純粋 NestJS 共通基盤パッケージ**です。`@nestjs/core`・Express / Fastify・HTTP 概念への依存を一切持たず（peerDependencies は `@nestjs/common`, `@stardustsorcery/lib-common`, `reflect-metadata` のみ）、トランスポート中立な `AsyncLocalStorage<RequestContext>` 相関コンテキストと OpenTelemetry 準拠構造化ロギングの NestJS DI 統合を提供します。

- **トランスポート非依存の `AsyncLocalStorage<RequestContext>` 相関コンテキスト（`RequestContextService`, `getRequestContext`, `getRequestId`, `runWithRequestContext`）**: Node.js 標準 `node:async_hooks` のみで実装されたアンビエント相関コンテキスト器です。HTTP リクエスト（`nestjs-lib-appcore` 等の入口ミドルウェアが格納）だけでなく、Kafka / BullMQ コンシューマ・cron・バッチジョブからも同一の `RequestContextService` / `getRequestId()` で `requestId` と W3C `trace` を伝播・参照できます。
- **相関 ID・W3C Trace 自動バインド構造化ロギング（`LoggingModule`, `createNestLogger`, `LOGGER_TOKEN`, `@InjectLogger()`）**: `LoggingModule.forRoot(...)` / `forRootAsync(...)`（既定 `isGlobal: true`）により、`@stardustsorcery/lib-common` の構造化 `Logger`・`NestLoggerService`・`RequestContextService` を DI スコープへ一括提供します。`createNestLogger` は既定で `getRequestContext()` を `context` コールバックへ自動結線するため、手動のボイラープレートなしで全ログへ `attributes.requestId` と W3C `traceId` / `spanId` / `traceFlags` が自動付与されます（ユーザー定義の `context` フックとも安全にマージされます）。また `serviceName` オプションから OpenTelemetry `resource['service.name']` を簡潔に設定できます。
- **`@nestjs/common` `LoggerService` ブリッジ（`NestLoggerService`）**: `{bufferLogs: true}` と `app.useLogger(app.get(NestLoggerService))`（`nestjs-lib-appcore` の `startNestApp` / `configureNestApp` では自動配線）により、NestJS 内部や各ライブラリの `new Logger('Ctx')` 出力をすべて `lib-common` の単一ロギングパイプライン（OTel Logs Data Model 1 行 NDJSON / ローカル開発用コンソール）へ集約します。
- **Node.js `process.env` 構成境界（`resolveNodeLoggerEnv`）**: `NODE_ENV`（`'development'` / `'test'` -> `'local'`、それ以外は fail-safe な `'server'`）と `LOG_LEVEL`（既定 `'info'`、不正値は fail-fast な `RangeError`）を決定論的に解決します。

## 責務境界（やること・やらないこと）

| やること（`nestjs-lib-common` の責務）                                                                                              | やらないこと（他パッケージ・アプリ層の責務）                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `node:async_hooks` `AsyncLocalStorage<RequestContext>` によるトランスポート非依存の相関コンテキスト保持（`RequestContextService`）  | `@stardustsorcery/lib-common` シンボルの再エクスポート（`export *` 禁止。エラー・相関 ID 等は直接 import）          |
| `LoggingModule.forRoot` / `forRootAsync` による `Logger`（`LOGGER_TOKEN`）・`NestLoggerService`・`RequestContextService` の DI 提供 | `@nestjs/core`・Express / Fastify 等の HTTP アダプタ依存、HTTP ヘッダ解析・レスポンスヘッダ付与（`appcore` の責務） |
| `createNestLogger` における `getRequestContext()`（`requestId` + W3C `trace`）自動バインドおよび `serviceName` 設定                 | Kubernetes `/livez`・`/readyz`・`/startupz` ヘルスプローブ・起動ランナー（`nestjs-lib-appcore` の責務）             |
| `@nestjs/common` `LoggerService` シグネチャ（3 引数 `(message, stack, context)` スタック復元含む）の正規化委譲                      | REST RFC 9457 / tRPC プロトコル変換（`nestjs-lib-rest` / `nestjs-lib-trpc` の責務）                                 |

## インストール

```bash
pnpm add @stardustsorcery/nestjs-lib-common @stardustsorcery/lib-common
```

Peer dependencies: `@stardustsorcery/lib-common`（`^1.0.0`）, `@nestjs/common`（`^11.0.0 || ^12.0.0`）, `reflect-metadata`（`^0.2.0`）

## クイックスタート（`usecase` / `infra` 層での利用）

`usecase` 層や `infra` 層のサービスクラスは、`@nestjs/core` や `nestjs-lib-appcore` に一切依存することなく、`@InjectLogger()` と `RequestContextService` を注入できます。

```ts
import {Injectable, Module} from '@nestjs/common';
import {UpstreamError, type Logger} from '@stardustsorcery/lib-common';
import {
  InjectLogger,
  LoggingModule,
  RequestContextService,
} from '@stardustsorcery/nestjs-lib-common';

@Injectable()
export class ChargeOrderUseCase {
  private readonly log: Logger;

  constructor(
    @InjectLogger() logger: Logger,
    private readonly requestContext: RequestContextService,
  ) {
    this.log = logger.child({component: 'ChargeOrderUseCase'});
  }

  charge(orderId: string): string {
    const requestId = this.requestContext.getRequestId() ?? 'background';
    // LoggingModule / createNestLogger が AsyncLocalStorage 上の requestId と W3C trace を自動付与
    this.log.info('Charging order', {orderId});
    return requestId;
  }

  handleFailure(orderId: string): void {
    const error = new UpstreamError('Payment provider timeout', {
      cause: new Error('ETIMEDOUT'),
    });
    this.log.error('Charge failed', {orderId, error});
  }
}

@Module({
  imports: [
    // HTTP アプリでは AppCoreModule.forRoot({ serviceName: 'payment-api' }) が内部で LoggingModule を構成します。
    // 単体テスト・CLI・スタンドアロンワーカーでは LoggingModule を直接利用できます。
    LoggingModule.forRoot({
      serviceName: 'payment-worker',
    }),
  ],
  providers: [ChargeOrderUseCase],
})
export class PaymentWorkerModule {}
```

### 非 HTTP ジョブ・メッセージコンシューマでの相関コンテキスト開始

Kafka / BullMQ コンシューマやバッチ処理では、`requestContext.run({ requestId, trace }, () => ...)`（または関数 `runWithRequestContext`）でスコープを開始するだけで、配下のすべての構造化ログおよび `@stardustsorcery/nestjs-lib-trpc/client` の送信 `x-request-id` ヘッダへ自動的に伝播します。

```ts
import {
  resolveRequestId,
  parseW3cTraceparent,
} from '@stardustsorcery/lib-common';
import {runWithRequestContext} from '@stardustsorcery/nestjs-lib-common';

await runWithRequestContext(
  {
    requestId: resolveRequestId(message.headers['x-request-id']),
    trace: parseW3cTraceparent(message.headers['traceparent']),
  },
  async () => {
    await chargeOrderUseCase.charge(message.orderId);
  },
);
```

### 非同期構成（`LoggingModule.forRootAsync`）

DI 管理の設定プロバイダから動的にオプションを組み立てる場合は `LoggingModule.forRootAsync`（`useFactory` / `useClass` / `useExisting` のいずれか 1 つを排他指定）を使用します。

```ts
import {Injectable, Module} from '@nestjs/common';
import {LoggingModule} from '@stardustsorcery/nestjs-lib-common';

@Injectable()
class AppEnvConfig {
  readonly serviceName = 'worker-service';
  readonly env = process.env;
}

@Module({
  imports: [
    LoggingModule.forRootAsync({
      useFactory: (config: AppEnvConfig) => ({
        env: config.env,
        serviceName: config.serviceName,
      }),
      inject: [AppEnvConfig],
      extraProviders: [AppEnvConfig],
    }),
  ],
})
export class WorkerModule {}
```

## 個別機能の詳細

### 1. Node.js 環境変数解決境界と自動相関バインド（`createNestLogger`, `resolveNodeLoggerEnv`）

- **`NODE_ENV` から `preset` への解決（`resolvePresetFromNodeEnv`）**: `'development'` または `'test'` の場合のみ人間可読な `'local'` を返し、`'production'`・`'staging'`・未設定を含むその他すべての値では fail-safe な `'server'`（OpenTelemetry Logs Data Model 準拠 1 行 NDJSON）を返します。
- **`LOG_LEVEL` から `level` への解決（`resolveLogLevelFromEnv`）**: 未設定または空白のみの場合は `fallback`（既定 `'info'`）を返し、不正文字列には起動時に fail-fast な `RangeError` を送出します。
- **`serviceName` と自動 `RequestContext` マージ**: `serviceName`（非空文字列）は `resource['service.name']` に設定されます（明示的な `resource['service.name']` が優先）。また `AsyncLocalStorage` 上に `RequestContext` が存在する場合は `{ attributes: { requestId }, trace }` を自動解決し、ユーザー指定の `options.context` がある場合はユーザー側の属性・`trace` を優先してマージします。

### 2. NestJS `LoggerService` ブリッジ仕様（`NestLoggerService`）

- **レベル変換と早期短絡評価**: `verbose` / `debug` -> `'debug'`、`log` -> `'info'`、`warn` -> `'warn'`、`error` / `fatal` -> `'error'` へマッピングし、無効レベル時は引数解析やオブジェクト割り当てを行わず即座にリターンします。
- **3 引数 `(message, stack, context)` からの OpenTelemetry `exception.*` 復元**: `Error` / `BaseError` インスタンスの直接渡しに加え、`new Logger('Ctx').error('Failed', err.stack)` のようなスタック文字列呼び出しからも `Error` を再構築して `attributes.error` に設定するため、`'server'` プリセットの `exception.type` / `exception.message` / `exception.stacktrace` 出力と `'local'` プリセットのスタック表示が一貫して機能します。

## 主なエクスポート一覧

| シンボル                                                                       | 用途                                                                                                                                        |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `RequestContextService`                                                        | `getContext()` / `getRequestId()` / `run(context, callback)` を提供するトランスポート非依存の DI サービス                                   |
| `getRequestContext` / `getRequestId` / `runWithRequestContext`                 | DI 外からも現在の `RequestContext` / `requestId` を参照・開始できる `AsyncLocalStorage` 関数群                                              |
| `LoggingModule`                                                                | `forRoot` / `forRootAsync`（既定 `isGlobal: true`）で `LOGGER_TOKEN`・`NestLoggerService`・`RequestContextService` を提供する動的モジュール |
| `LOGGING_MODULE_OPTIONS`                                                       | `LoggingModule` 設定オブジェクトの DI トークン                                                                                              |
| `LoggingOptions` / `LoggingModuleOptions` / `LoggingModuleExtras`              | 同期モジュール構成・`createNestLogger` の設定型（`serviceName?` 含む）およびグローバル公開・追加プロバイダ設定型                            |
| `LoggingModuleAsyncOptions` / `LoggingAsyncOptions` / `LoggingOptionsFactory`  | 非同期モジュール構成（`useFactory` / `useClass` / `useExisting`）の設定型・ファクトリ型                                                     |
| `createNestLogger`                                                             | `process.env` 既定値補完・`serviceName`・`getRequestContext()` 自動バインド付きの `lib-common` `Logger` 生成関数                            |
| `LOGGER_TOKEN` / `InjectLogger`                                                | DI 管理の `lib-common` `Logger` トークンおよびパラメータ／プロパティ注入デコレータ                                                          |
| `NestLoggerService`                                                            | `app.useLogger(...)` に対応する `@nestjs/common` `LoggerService` アダプタクラス                                                             |
| `resolveNodeLoggerEnv` / `resolvePresetFromNodeEnv` / `resolveLogLevelFromEnv` | `NODE_ENV` -> `'local' \| 'server'` および `LOG_LEVEL` 検証・解決ヘルパー関数群                                                             |
| `ProcessEnvLike` / `NodeLogPreset` / `ResolvedNodeLoggerEnv`                   | 環境変数マップ構造型および Node.js 向けプリセット・解決結果型                                                                               |
