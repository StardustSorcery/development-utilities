# `@stardustsorcery/nestjs-lib-common`

6 カテゴリ命名体系の `{framework}-lib-common` に位置づく、[`@stardustsorcery/lib-common`](../lib-common/README.md)（`peerDependencies`）のユニバーサル構造化ロギング基盤を NestJS DI コンテナおよび `@nestjs/common` の `LoggerService` 契約へ接続する、トランスポート・HTTP アダプタ非依存の NestJS ロギング・環境変数解決アダプタパッケージです。

- **NestJS DI 統合（`LoggingModule`, `LOGGER_TOKEN`, `@InjectLogger()`）**: `LoggingModule.forRoot(...)` / `forRootAsync(...)`（既定 `isGlobal: true`）により、`@stardustsorcery/lib-common` の構造化 `Logger` と NestJS 標準互換の `NestLoggerService` を DI スコープへ提供します。
- **`@nestjs/common` `LoggerService` ブリッジ（`NestLoggerService`）**: `{bufferLogs: true}` と `app.useLogger(app.get(NestLoggerService))` を組み合わせることで、NestJS フレームワーク内部・例外フィルタ・各サービスの `new Logger('Ctx')` 出力をすべて `lib-common` の単一ロギングパイプライン（OpenTelemetry Logs Data Model 準拠 1 行 NDJSON / ローカル開発用コンソール）へ集約します。
- **Node.js `process.env` 構成境界（`createNestLogger`, `resolveNodeLoggerEnv`）**: ランタイム非依存の `lib-common` が意図的に持たない `process.env` 解決境界を担い、`NODE_ENV`（`'development'` / `'test'` -> `'local'`、それ以外は fail-safe な `'server'`）と `LOG_LEVEL`（既定 `'info'`、不正値は fail-fast な `RangeError`）を決定論的に解決します。
- **HTTP アダプタ・プロトコル非依存**: Express・Fastify・`@nestjs/core`・`@nestjs/terminus` へのランタイム依存を持たず、REST・tRPC・GraphQL・Microservices・スタンドアロン CLI / ワーカー（`NestFactory.createApplicationContext`）のいずれでも同一構成で利用できます。

## 責務境界（やること・やらないこと）

| やること（`nestjs-lib-common` の責務）                                                                        | やらないこと（他パッケージ・アプリ層の責務）                                                                       |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `LoggingModule.forRoot` / `forRootAsync` による `Logger`（`LOGGER_TOKEN`）と `NestLoggerService` の DI 提供   | `@stardustsorcery/lib-common` シンボルの再エクスポート（`export *` 無。エラー・相関 ID・ロガー型は直接 import）    |
| `@nestjs/common` `Logger` / `LoggerService` シグネチャ（3 引数 `(message, stack, context)` 含む）の正規化委譲 | ログレコード正規化・`BaseError` シリアライズ・OpenTelemetry NDJSON 整形本体（`lib-common` の責務）                 |
| Node.js `process.env`（`NODE_ENV`, `LOG_LEVEL`）からの既定 `preset` / `level` 解決と起動時検証                | HTTP リクエスト単位の `AsyncLocalStorage` 管理・Kubernetes ヘルスプローブ（`nestjs-lib-appcore` の責務）           |
| スタック文字列からの `Error` 復元による OpenTelemetry `exception.*` 属性の一貫出力                            | REST RFC 9457 / tRPC 変換（`nestjs-lib-appcore-rest` / `nestjs-lib-appcore-trpc`）・特定 HTTP アダプタ実装への結合 |

## インストール

```bash
pnpm add @stardustsorcery/nestjs-lib-common @stardustsorcery/lib-common
```

Peer dependencies: `@stardustsorcery/lib-common`（`^1.0.0`）, `@nestjs/common`（`^11.0.0 || ^12.0.0`）, `reflect-metadata`（`^0.2.0`）

## クイックスタート（`nestjs-lib-appcore` 相関 ID 連携）

[`@stardustsorcery/nestjs-lib-appcore`](../nestjs-lib-appcore/README.md) と併用する場合、パッケージ間の直接依存を増やすことなく、`context` フックに `getRequestId()`（`AsyncLocalStorage`）を渡すだけで全ログへ `requestId`（および必要に応じて W3C `trace`）を自動付与できます。また `AppCoreRestModule`・`TrpcModule`・`HealthModule` 等の `new Logger(...)` 出力も `app.useLogger(app.get(NestLoggerService))` 経由で自動的に構造化出力へ統合されます。

```ts
import {Injectable, Logger as NestLogger, Module} from '@nestjs/common';
import {NestFactory} from '@nestjs/core';
import {UpstreamError, type Logger} from '@stardustsorcery/lib-common';
import {
  getRequestId,
  RequestContextModule,
} from '@stardustsorcery/nestjs-lib-appcore';
import {
  InjectLogger,
  LoggingModule,
  NestLoggerService,
} from '@stardustsorcery/nestjs-lib-common';

@Injectable()
export class PaymentGatewayService {
  // 1. 構造化属性・child() を直接扱う場合は @InjectLogger() で lib-common の Logger を注入
  private readonly log: Logger;
  // 2. NestJS 標準の new Logger('Ctx') も app.useLogger(...) 経由で同じシンクへ統合される
  private readonly nestLogger = new NestLogger(PaymentGatewayService.name);

  constructor(@InjectLogger() logger: Logger) {
    this.log = logger.child({component: 'payment-gateway'});
  }

  charge(orderId: string): void {
    this.nestLogger.log(`Charging order ${orderId}`);

    const error = new UpstreamError('Payment provider timeout', {
      cause: new Error('ETIMEDOUT'),
    });
    this.log.error('Charge failed', {orderId, error});
  }
}

@Module({
  imports: [
    RequestContextModule.forRoot(),
    LoggingModule.forRoot({
      resource: {'service.name': 'payment-api', 'service.version': '1.0.0'},
      context: () => {
        const requestId = getRequestId();
        return requestId !== undefined ? {attributes: {requestId}} : undefined;
      },
    }),
  ],
  providers: [PaymentGatewayService],
})
export class AppModule {}

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, {bufferLogs: true});
  app.useLogger(app.get(NestLoggerService));
  app.enableShutdownHooks();
  await app.listen(3000);
}
void bootstrap;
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
        resource: {'service.name': config.serviceName},
      }),
      inject: [AppEnvConfig],
      extraProviders: [AppEnvConfig],
    }),
  ],
})
export class WorkerModule {}
```

## 個別機能の詳細

### 1. Node.js 環境変数解決境界（`createNestLogger`, `resolveNodeLoggerEnv`, `resolvePresetFromNodeEnv`, `resolveLogLevelFromEnv`）

- **`NODE_ENV` から `preset` への解決（`resolvePresetFromNodeEnv`）**: 前後空白を除去し小文字化した値が `'development'` または `'test'` の場合のみ人間可読な `'local'` を返し、`'production'`・`'staging'`・未設定・空文字を含むその他すべての値では fail-safe な `'server'`（OpenTelemetry Logs Data Model 準拠 1 行 NDJSON）を返します。
- **`LOG_LEVEL` から `level` への解決（`resolveLogLevelFromEnv`）**: 未設定または空白のみの場合は `fallback`（既定 `'info'`）を返し、非空文字列が `'debug' | 'info' | 'warn' | 'error' | 'silent'` 以外の場合は起動時に fail-fast な `RangeError` を送出します。
- **`createNestLogger(options)` と事前検証**: `options.logger` が渡された場合はそのインスタンスをそのまま使用し、それ以外は未指定の `level` / `preset` のみを `options.env ?? process.env` から補完して `createLogger(...)` に委譲します（`options.level` や `options.preset` を明示指定した場合、対応する環境変数は評価されません）。`LoggingModule.forRoot(options)` はモジュール登録時に `createNestLogger(options)` を即時検証します。

### 2. NestJS `LoggerService` ブリッジ仕様（`NestLoggerService`）

- **レベル変換と早期短絡評価**: `verbose` / `debug` -> `'debug'`、`log` -> `'info'`、`warn` -> `'warn'`、`error` / `fatal` -> `'error'` へマッピングします。各メソッド冒頭で `this.logger.isLevelEnabled(targetLevel)` を確認し、無効レベル時は可変長引数の解析や属性オブジェクト割り当てを一切行わず即座にリターンします。
- **`new Logger('Ctx')` と 3 引数 `(message, stack, context)` の構造化変換**:
  - **非エラーメソッド（`log`, `warn`, `debug`, `verbose`）**: 末尾の非空文字列引数を `attributes.context` として取り出し、残りの引数から最初の `Error` を `attributes.error` に、プレーンオブジェクトを属性マップへ安全にコピー（`Object.defineProperty` による `__proto__` 汚染防止）、残余の位置引数を `attributes.extra`（衝突時は `attributes.extraParams`）へ格納します。
  - **エラーメソッド（`error`, `fatal`）と OpenTelemetry `exception.*` 復元**:
    - `new Logger('Ctx').error(err)`（NestJS 内部で `(err, undefined, 'Ctx')` として渡される呼び出し）や `Error` / `BaseError` インスタンスの直接渡しでは、例外本体を `attributes.error` に設定し、`lib-common` の `serializeError` によって `BaseError` メタデータ（`code`, `category`, `retryable`）・`cause` 連鎖・スタックトレースを欠落なく構造化します。
    - `new Logger('Ctx').error('Database failed', err.stack)` のような 3 引数 `(message, stack, context)` 呼び出し（`ProblemDetailsExceptionFilter`・`TrpcModule`・`HealthModule` 等を含む）でスタック文字列のみが渡された場合、スタックフレーム（`\n    at ...` または `\nCaused by:`）を判定して先頭行（`ErrorType: message`）から `Error` インスタンス（`name`, `message`, `stack`）を再構築し `attributes.error` に設定します。これにより `'server'` プリセット（OTel NDJSON）の `exception.type` / `exception.message` / `exception.stacktrace` 属性出力と `'local'` プリセットの複数行スタック表示がそのまま機能します。スタックトレース形式ではない第 2 文字列引数は `attributes.stack` として記録されます。
- **DI メタデータ安全性**: コンストラクタは `(@Inject(LOGGER_TOKEN) public readonly logger: Logger)` の単一引数のみで構成されており、`emitDecoratorMetadata` 有効時に未トークンの `String` 依存が発生しません。固定コンテキストを持つ `LoggerService` インスタンスを手動生成する場合は `new NestLoggerService(logger.child({context: 'Worker'}))` を利用できます。

## 主なエクスポート一覧

| シンボル                                                                       | 用途                                                                                      |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `LoggingModule`                                                                | `forRoot` / `forRootAsync`（既定 `isGlobal: true`）を提供するロギング動的モジュール       |
| `LOGGING_MODULE_OPTIONS`                                                       | `LoggingModule` 設定オブジェクトの DI トークン                                            |
| `LoggingOptions` / `LoggingModuleOptions` / `LoggingModuleExtras`              | 同期モジュール構成・`createNestLogger` の設定型およびグローバル公開・追加プロバイダ設定型 |
| `LoggingModuleAsyncOptions` / `LoggingAsyncOptions` / `LoggingOptionsFactory`  | 非同期モジュール構成（`useFactory` / `useClass` / `useExisting`）の設定型・ファクトリ型   |
| `createNestLogger`                                                             | `process.env`（`NODE_ENV`, `LOG_LEVEL`）既定値補完付きの `lib-common` `Logger` 生成関数   |
| `LOGGER_TOKEN` / `InjectLogger`                                                | DI 管理の `lib-common` `Logger` トークンおよびパラメータ／プロパティ注入デコレータ        |
| `NestLoggerService`                                                            | `app.useLogger(...)` に対応する `@nestjs/common` `LoggerService` アダプタクラス           |
| `resolveNodeLoggerEnv` / `resolvePresetFromNodeEnv` / `resolveLogLevelFromEnv` | `NODE_ENV` -> `'local' \| 'server'` および `LOG_LEVEL` 検証・解決ヘルパー関数群           |
| `ProcessEnvLike` / `NodeLogPreset` / `ResolvedNodeLoggerEnv`                   | 環境変数マップ構造型および Node.js 向けプリセット・解決結果型                             |
