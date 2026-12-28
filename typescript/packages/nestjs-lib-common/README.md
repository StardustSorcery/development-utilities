# `@stardustsorcery/nestjs-lib-common`

Clean Architecture 準拠の 5 カテゴリ（4 レイヤー）命名体系の **L2 `{framework}-lib-common`** に位置づく、**`usecase` 層および `infra` 層から安全に参照可能な純粋 NestJS 共通基盤パッケージ**です。Express / Fastify 等の HTTP トランスポート概念や特定データストア（MongoDB / PostgreSQL / MySQL 等）への依存を一切持たず（`peerDependencies` は `@nestjs/common`, `@nestjs/core`, `@stardustsorcery/lib-common`, `reflect-metadata`, `zod` のみ）、トランスポート中立な `AsyncLocalStorage<RequestContext>` 相関コンテキスト、OpenTelemetry 準拠構造化ロギング、Zod v4 バリデーション統合済みの DB 非依存・Kubernetes Secret 対応 `ConfigService`、動的モジュール非同期登録ヘルパー、および DB 非依存のメソッドレベル宣言的 `@Transactional()` トランザクション基盤を提供します。

- **トランスポート非依存の `AsyncLocalStorage<RequestContext>` 相関コンテキスト（`RequestContextService`, `getRequestContext`, `getRequestId`, `runWithRequestContext`）**: Node.js 標準 `node:async_hooks` のみで実装されたアンビエント相関コンテキスト器です。HTTP リクエスト（`nestjs-lib-appcore` 等の入口ミドルウェアが格納）だけでなく、Kafka / BullMQ コンシューマ・cron・バッチジョブからも同一の `RequestContextService` / `getRequestId()` で `requestId` と W3C `trace` を伝播・参照できます。
- **相関 ID・W3C Trace 自動バインド構造化ロギング（`LoggingModule`, `createNestLogger`, `LOGGER_TOKEN`, `@InjectLogger()`）**: `LoggingModule.forRoot(...)` / `forRootAsync(...)`（既定 `isGlobal: true`）により、`@stardustsorcery/lib-common` の構造化 `Logger`・`NestLoggerService`・`RequestContextService` を DI スコープへ一括提供します。`createNestLogger` は既定で `getRequestContext()` を `context` コールバックへ自動結線するため、手動のボイラープレートなしで全ログへ `attributes.requestId` と W3C `traceId` / `spanId` / `traceFlags` が自動付与されます。
- **`@nestjs/common` `LoggerService` ブリッジ（`NestLoggerService`）**: `{bufferLogs: true}` と `app.useLogger(app.get(NestLoggerService))` により、NestJS 内部や各ライブラリの `new Logger('Ctx')` 出力をすべて `lib-common` の単一ロギングパイプラインへ集約します。
- **Zod v4 統合・DB 非依存の設定・Kubernetes Secret 解決基盤（`ConfigModule`, `ConfigService`, `ConfigReader`, `parseConfig`, `resolveEnvOrFileValue`）**: `<PREFIX>_<KEY>` 環境変数・`<PREFIX>_<KEY>_FILE` ファイルパス・Kubernetes `..data` シンボリックリンク構成の `<PREFIX>_SECRETS_DIR` マウントボリュームを統一優先順位とインメモリ `node:fs` ファイルキャッシュ（既定 `cacheFiles: true`）付きで解決し、Zod v4 による型安全なスカラ取得および構造化オブジェクト検証（`config.parse(schema, input, label?)` -> `ConfigError`）を提供します。
- **DB 非依存の宣言的 `@Transactional()` トランザクション基盤（`TransactionModule`, `@Transactional()`, `TransactionalService`, `TransactionManagerRegistry`）**: メソッドレベルの `@Transactional(options?)`（Zod v4 `TransactionalOptionsSchema` 厳密検証）・2 種類の伝播モード（`REQUIRED`, `REQUIRES_NEW`）・正規 `manager.name` キーによるマルチ DB マネージャ `AsyncLocalStorage` 分離と `'default'` 解決を一元実装します。MongoDB / PostgreSQL / MySQL 等の各 DB パッケージは `TransactionManager.executeInNewTransaction` のみを実装するだけで、`usecase` 層から完全に DB 非依存の `@Transactional()` を利用できます。

## 責務境界（やること・やらないこと）

| やること（`nestjs-lib-common` の責務）                                                                                              | やらないこと（他パッケージ・アプリ層の責務）                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `node:async_hooks` `AsyncLocalStorage<RequestContext>` によるトランスポート非依存の相関コンテキスト保持（`RequestContextService`）  | `@stardustsorcery/lib-common` シンボルの再エクスポート（`export *` 禁止。エラー・相関 ID 等は直接 import）     |
| `LoggingModule.forRoot` / `forRootAsync` による `Logger`（`LOGGER_TOKEN`）・`NestLoggerService`・`RequestContextService` の DI 提供 | Express / Fastify 等の HTTP アダプタ依存、HTTP ヘッダ解析・レスポンスヘッダ付与（`nestjs-lib-appcore` の責務） |
| 環境変数・`*_FILE`・Kubernetes `SECRETS_DIR` からの設定・シークレット解決と Zod v4 スキーマ検証（`ConfigModule`, `ConfigService`）  | Kubernetes `/livez`・`/readyz`・`/startupz` ヘルスプローブ・起動ランナー（`nestjs-lib-appcore` の責務）        |
| DB 非依存のメソッドレベル `@Transactional()`・伝播モード（`REQUIRED` / `REQUIRES_NEW`）・正規キー `AsyncLocalStorage` 管理          | MongoDB `ClientSession` や RDBMS コネクション等の特定 DB ドライバ実装（`nestjs-lib-mongodb` 等の L3b の責務）  |

## インストール

```bash
pnpm add @stardustsorcery/nestjs-lib-common @stardustsorcery/lib-common zod
```

Peer dependencies: `@stardustsorcery/lib-common`, `@nestjs/common`（`^11.0.0 || ^12.0.0`）, `@nestjs/core`（`^11.0.0 || ^12.0.0`）, `reflect-metadata`（`^0.2.0`）, `zod`（`^4.0.0`）

## クイックスタート（`usecase` / `infra` 層での利用）

`usecase` 層のクラスは、HTTP アダプタや特定 DB ドライバ（`mongodb`, `pg`, `mysql2` 等）に一切依存せず、`@InjectLogger()`・`RequestContextService`・`ConfigService`・`@Transactional()` を利用できます。

```ts
import {Injectable, Module} from '@nestjs/common';
import type {Logger} from '@stardustsorcery/lib-common';
import {
  ConfigModule,
  ConfigService,
  InjectLogger,
  LoggingModule,
  RequestContextService,
  TransactionModule,
  Transactional,
} from '@stardustsorcery/nestjs-lib-common';

@Injectable()
export class ChargeOrderUseCase {
  private readonly log: Logger;

  constructor(
    @InjectLogger() logger: Logger,
    private readonly requestContext: RequestContextService,
    private readonly config: ConfigService,
  ) {
    this.log = logger.child({component: 'ChargeOrderUseCase'});
  }

  @Transactional()
  async charge(orderId: string): Promise<string> {
    const currency = this.config.getString('DEFAULT_CURRENCY') ?? 'JPY';
    const requestId = this.requestContext.getRequestId() ?? 'background';
    this.log.info('Charging order inside transaction', {orderId, currency});
    return requestId;
  }
}

@Module({
  imports: [
    ConfigModule.forRoot({isGlobal: true, prefix: 'PAYMENT'}),
    TransactionModule.forRoot({isGlobal: true}),
    LoggingModule.forRoot({serviceName: 'payment-worker'}),
  ],
  providers: [ChargeOrderUseCase],
})
export class PaymentWorkerModule {}
```

## 個別機能の詳細

### 1. 設定・Kubernetes Secret 解決と Zod v4 バリデーション（`ConfigModule`, `ConfigService`, `parseConfig`, `resolveEnvOrFileValue`）

- **単一クラストークン DI**: `ConfigModule.forRoot(...)` / `forRootAsync(...)`（既定 `isGlobal: true`）は `ConfigService` を直接クラストークンとして提供します（`RequestContextService` と同じ単一トークン設計）。
- **解決優先順位**:
  1. `<PREFIX>_<KEY>`（`prefix` 未指定時は `<KEY>`）
  2. `<PREFIX>_<KEY>_FILE`（直接環境変数と両方非空で設定されている場合、またはファイル読取失敗・空ファイル時は `BaseError` 継承・`expose: false` の `ConfigError` を送出）
  3. `<secretsDir>/<kebab-key>`（呼び出し時 `options.secretsDir` > `<PREFIX>_SECRETS_DIR` / `SECRETS_DIR` > `ConfigOptions.secretsDir`。Kubernetes Secret ボリュームの `..data` シンボリックリンクを透過解決）
- **シークレット空白保持とインメモリキャッシュ**: `getSecret` / `getRequiredSecret` は既定で `trimMode: 'trailing-newline'`（末尾 `\r?\n` のみ除去しパスワード中の意図的な空白を保持）を使用します。`ConfigService` は既定 `cacheFiles: true` により同一ファイルパスの `node:fs` 読み取りを 1 回のみ実行してキャッシュします（`clearCache()` で明示破棄可能）。
- **Zod v4 ベースの型付き取得・構造化検証メソッド**: `getString`, `getRequiredString`, `getSecret`, `getRequiredSecret`, `getNumber`（`min` / `max` 対応）, `getInt`（安全整数 + `min` / `max` 対応）, `getBoolean`（Zod v4 `z.stringbool` による `true`/`1`/`yes` vs `false`/`0`/`no`）, `has`, および任意の Zod v4 スキーマで構造化オブジェクトを検証して `ZodError` を `ConfigError`（`issues` + `cause` 付き）へ変換する `config.parse(schema, input, label?)` / `parseConfig(schema, input, label?)`。

### 2. DB 非依存 `@Transactional()` 基盤（`TransactionModule`, `TransactionalService`）

- **伝播モード（`TransactionPropagation`）**:
  - `'REQUIRED'`（既定）: 対象マネージャの既存トランザクションがあれば参加し、なければ新規開始
  - `'REQUIRES_NEW'`: 対象マネージャの既存トランザクションを一時中断（他 DB マネージャのコンテキストは維持）して独立した新規トランザクションを開始
- **メソッドレベル専用デコレータと Zod v4 厳密検証**: `@Transactional(options?)` はメソッド専用デコレータ（`MethodDecorator`）であり、内部ヘルパーメソッドやライフサイクルフックの意図しない暗黙ラップを防ぎます。オプション（`manager`, `propagation`, `timeoutMs`, `driverOptions`）は `TransactionalOptionsSchema`（`z.strictObject(...)`）によりデコレート時・メタデータ読取時・`TransactionalService.run` 実行時に検証され、不正値や未知キーは `TransactionError`（`BaseError` 継承・`expose: false`）を送出します。`TransactionExplorer` は `WeakSet` でラップ済みメソッドを追跡してインスタンスへ冪等バインドするため、同一クラス内の `this.otherMethod()` 呼び出しや `@SetMetadata`・`.name` も維持されます。
- **正規 `manager.name` による `AsyncLocalStorage` 単一キー管理**: 名前付きマネージャ（例: `name: 'activity-store'`）を `{ isDefault: true }` で `TransactionManagerRegistry` に登録すると、`@Transactional()`（既定 `'default'`）実行時もレジストリ経由で正規名 `'activity-store'` へ解決され、`AsyncLocalStorage` には正規 `manager.name` のみをキーとして格納します。`getCurrentTransactionContext(manager?, guard?)` / `TransactionalService.getCurrentContext(manager?, guard?)` は既定で `unknown` を返し、型ガード関数 `guard` を渡すことで `as` キャストなしに型安全に絞り込めます。

### 3. ロギングと動的モジュール非同期オプション補助（`createNestLogger`, `NestLoggerService`, `createAsyncOptionsProviders`）

- `NODE_ENV`（`'development'` / `'test'` -> `'local'`、それ以外は `'server'`）と `LOG_LEVEL`（既定 `'info'`、不正値は `RangeError`）を解決し、`getRequestContext()`（`requestId` + W3C `trace`）を自動バインドします。
- `assertSingleAsyncOption` / `createAsyncOptionsProviders` / `ModuleAsyncOptions` により、呼び出しごとに一意な `Symbol(...)` トークンを生成する下流の動的モジュール（`nestjs-lib-mongodb` 等）でも `...args: never[]` や `as` キャストなしに `useFactory` / `useClass` / `useExisting` を型安全に構築できます。

## 主なエクスポート一覧

| シンボル                                                                                          | 用途                                                                                                                      |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `ConfigModule` / `ConfigService` / `ConfigReader` / `parseConfig`                                 | 環境変数・`*_FILE`・Kubernetes `SECRETS_DIR` 対応の DB 非依存設定モジュール・DI サービス・Zod v4 構造化検証ヘルパー       |
| `ConfigError` / `resolveEnvOrFileValue` / `SecretFileTrimMode` / `ResolveEnvOrFileValueOptions`   | 単一キー環境変数／シークレットファイル解決関数・トリムモード・`BaseError` 継承（`expose: false`）設定エラークラス         |
| `TransactionModule` / `Transactional` / `TransactionalOptionsSchema` / `TransactionalService`     | メソッドレベル宣言的トランザクション動的モジュール・Zod v4 オプション検証スキーマ・`REQUIRED` / `REQUIRES_NEW` 実行基盤   |
| `TransactionManager` / `TransactionManagerRegistry` / `DEFAULT_TRANSACTION_MANAGER`               | 各 DB パッケージ（MongoDB / PostgreSQL / MySQL 等）が実装・登録する DB 非依存トランザクションマネージャポート＆レジストリ |
| `getCurrentTransactionContext` / `hasActiveTransaction`                                           | 正規 `manager.name` キーの `AsyncLocalStorage` トランザクションコンテキスト取得（型ガード絞り込み対応）・アクティブ判定   |
| `runWithTransactionContext` / `runWithoutTransactionContext`                                      | 指定マネージャキーのトランザクションコンテキスト束縛および `REQUIRES_NEW` 用単一マネージャ一時中断ヘルパー                |
| `TransactionError` / `TransactionManagerNotFoundError`                                            | `BaseError` 継承（`expose: false`）のトランザクション基盤・未登録マネージャエラー階層                                     |
| `assertSingleAsyncOption` / `createAsyncOptionsProviders` / `ModuleAsyncOptions`                  | NestJS 動的モジュール `forRootAsync` 向けの単一戦略検証および型安全な非同期プロバイダ生成ヘルパー                         |
| `RequestContextService` / `getRequestContext` / `getRequestId` / `runWithRequestContext`          | トランスポート非依存の `AsyncLocalStorage<RequestContext>` 相関コンテキスト DI サービス・関数群                           |
| `LoggingModule` / `createNestLogger` / `LOGGER_TOKEN` / `InjectLogger` / `NestLoggerService`      | OpenTelemetry 準拠構造化ロガー DI モジュール・生成関数・注入デコレータ・NestJS `LoggerService` アダプタ                   |
| `resolveNodeLoggerEnv` / `resolvePresetFromNodeEnv` / `resolveLogLevelFromEnv` / `ProcessEnvLike` | `NODE_ENV`・`LOG_LEVEL` 環境変数解決ヘルパーおよび `process.env` 互換マップ型                                             |
