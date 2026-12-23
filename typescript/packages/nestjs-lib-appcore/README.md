# `@stardustsorcery/nestjs-lib-appcore`

Clean Architecture 準拠の 5 カテゴリ（4 レイヤー）命名体系の **L4 `{framework}-lib-appcore`** に位置づく、**App 層（コンポジションルート・`main.ts`・統合テスト）専用の NestJS アプリケーションカーネルパッケージ**です。

`usecase` / `infra` 層向けの純粋共通基盤である [`@stardustsorcery/nestjs-lib-common`](../nestjs-lib-common/README.md)（`LoggingModule` + `AsyncLocalStorage<RequestContext>`）を土台に、HTTP 入口相関ミドルウェア・Kubernetes ヘルスプローブ・グレースフルシャットダウン制御・統一ブートストラップランナー（HTTP サーバーおよびポートレス `{ http: false }` ワーカー／ジョブ両対応）、ならびに `./testing` 統合テストハーネスを一元提供します。

- **統合コアモジュール（`AppCoreModule.forRoot` / `forRootAsync`）**:
  - `LoggingModule`（`nestjs-lib-common` の OpenTelemetry 準拠構造化ロガー・`NestLoggerService`・`RequestContextService`）を自動構成します（独自の `ConsoleLogger` サブクラスは持たずロギングパイプラインを完全一元化）。
  - `RequestContextModule`: HTTP モード時は Express 最上位フックで `x-request-id` と W3C `traceparent` を検証・解析して `nestjs-lib-common` の `AsyncLocalStorage` へ格納し、`X-Request-Id` 応答ヘッダをエコーします。`{ http: false }` ヘッドレスモード時は安全に no-op となります。
  - `HealthModule`: HTTP モード時は `@nestjs/terminus` ベースの `/livez`・`/readyz`・`/startupz` をグローバルプレフィックス非依存でマウントして `Symbol.for('@stardustsorcery/nestjs-express-mounts')` に登録し、OS シグナル受信時の Readiness ドレインを制御します。`{ http: false }` ヘッドレスモード時は HTTP ルートを登録せずドレイン状態管理のみを提供します。
  - アプリケーション構成の宣言的集約: `serviceName`, `globalPrefix`, `globalPrefixOptions`, `versioning`, `beforeInit`, `logging`, `requestContext`, `health` を `AppCoreModule` で一元宣言できます。
- **プログラマティック終了・ライフサイクル制御（`AppLifecycleService`）**:
  - `isShuttingDown()` および冪等な **`requestShutdown(reason?: string): Promise<void>`** を提供します。管理用 `/exit` エンドポイントや完了したバッチジョブから生の `process.exit()` を呼ぶことなく、Readiness DOWN 切り替えと全 NestJS シャットダウンフック（`beforeApplicationShutdown` / `onApplicationShutdown`）を経由した安全な終了を実行できます。
- **統一ブートストラップランナー（`startNestApp`, `createNestApp`, `configureNestApp`）**:
  - `main.ts` を `void startNestApp(AppModule);` の 1 行に標準化します（`{ bufferLogs: true }`、`NestLoggerService` 自動アタッチ & `flushLogs()`、`enableShutdownHooks()`、`AppLifecycleService` バインド、`globalPrefix` / `versioning` / `beforeInit` 適用、`PORT` リッスン）。
  - **`{ http: false }` ヘッドレスモード**: `await startNestApp(WorkerModule, { http: false })` により、HTTP ポートを一切開かない `INestApplicationContext`（Kafka コンシューマ・BullMQ ワーカー・単発バッチジョブ等）を同一のロギング・シャットダウンフック・`AppLifecycleService` パイプラインで起動できます。
- **統合テストハーネス（`@stardustsorcery/nestjs-lib-appcore/testing` — `createNestTestApp`）**:
  - 本番の `configureNestApp` と完全に同一の初期化パイプライン（既定 `logger: false`、`127.0.0.1:0` エフェメラルポート、`TestingModuleBuilder` オーバーライド対応）でテストアプリを起動し、`{ app, baseUrl, fetch, close }` を返します。`setup-app.ts` の二重管理を完全に排除します。

## 責務境界（やること・やらないこと）

| やること（`nestjs-lib-appcore` の責務）                                                                       | やらないこと（他パッケージ・アプリ層の責務）                                                                   |
| ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `AppCoreModule` による `LoggingModule` + `RequestContextModule` + `HealthModule` + `AppLifecycleService` 統合 | `usecase` / `infra` / `presentation` 層からの被参照（それらの層は `nestjs-lib-common` や各 `stack` を使用）    |
| HTTP 入口での `x-request-id` & W3C `traceparent` 抽出と `X-Request-Id` 応答ヘッダ付与                         | REST RFC 9457 `application/problem+json`・Zod パイプ・Swagger 生成（`nestjs-lib-rest` の責務）                 |
| Kubernetes `/livez`・`/readyz`・`/startupz` プローブ・`SIGTERM` ドレイン・`requestShutdown()` 制御            | tRPC クライアント／サーバーマウント（`nestjs-lib-trpc/client`・`nestjs-lib-trpc/server` の責務）               |
| `startNestApp` / `createNestApp` / `configureNestApp`（HTTP & `{ http: false }`）および `./testing` の提供    | `@stardustsorcery/lib-common` / `@stardustsorcery/nestjs-lib-common` シンボルの再エクスポート（`export *` 無） |

## インストール

```bash
pnpm add @stardustsorcery/nestjs-lib-appcore @stardustsorcery/nestjs-lib-common @stardustsorcery/lib-common @nestjs/terminus
```

- 必須 `peerDependencies`: `@stardustsorcery/lib-common`, `@stardustsorcery/nestjs-lib-common`, `@nestjs/common`, `@nestjs/core`, `@nestjs/terminus`, `reflect-metadata`
- 任意 `peerDependencies`（`peerDependenciesMeta` `optional: true`）:
  - HTTP モード利用時: `express`
  - `./testing` 利用時: `@nestjs/testing`

## クイックスタート

### 1. 標準 HTTP API アプリケーション（`AppCoreModule` + `startNestApp`）

```ts
// app.module.ts
import {Injectable, Module} from '@nestjs/common';
import {
  AppCoreModule,
  HealthIndicatorService,
} from '@stardustsorcery/nestjs-lib-appcore';
import {RestModule, setupSwagger} from '@stardustsorcery/nestjs-lib-rest';

@Injectable()
export class DatabaseHealthIndicator {
  constructor(
    private readonly healthIndicatorService: HealthIndicatorService,
  ) {}

  check() {
    return this.healthIndicatorService.check('database').up();
  }
}

@Module({
  imports: [
    AppCoreModule.forRoot({
      serviceName: 'order-api',
      globalPrefix: 'api',
      beforeInit: app => {
        setupSwagger(app, {
          title: 'Order API',
          version: '1.0.0',
        });
      },
      health: {
        gracefulShutdownTimeoutMs: 5000,
        readinessIndicators: {
          useFactory: (db: DatabaseHealthIndicator) => [() => db.check()],
          inject: [DatabaseHealthIndicator],
        },
        extraProviders: [DatabaseHealthIndicator],
      },
    }),
    RestModule.forRoot(),
  ],
})
export class AppModule {}

// main.ts
import {startNestApp} from '@stardustsorcery/nestjs-lib-appcore';
import {AppModule} from './app.module.js';

void startNestApp(AppModule);
```

### 2. ポートレス ヘッドレスワーカー / バッチジョブ（`{ http: false }` + `AppLifecycleService`）

```ts
import {Injectable, Module} from '@nestjs/common';
import type {Logger} from '@stardustsorcery/lib-common';
import {
  AppCoreModule,
  AppLifecycleService,
  startNestApp,
} from '@stardustsorcery/nestjs-lib-appcore';
import {
  InjectLogger,
  RequestContextService,
} from '@stardustsorcery/nestjs-lib-common';

@Injectable()
class NightlyBatchRunner {
  constructor(
    @InjectLogger() private readonly logger: Logger,
    private readonly requestContext: RequestContextService,
    private readonly lifecycle: AppLifecycleService,
  ) {}

  async execute(): Promise<void> {
    await this.requestContext.run({requestId: 'job-nightly-001'}, async () => {
      this.logger.info('Running nightly batch');
    });
    // 全 OnApplicationShutdown フックを経由して安全にクローズ
    await this.lifecycle.requestShutdown('batch-completed');
  }
}

@Module({
  imports: [AppCoreModule.forRoot({serviceName: 'nightly-batch'})],
  providers: [NightlyBatchRunner],
})
class BatchModule {}

const ctx = await startNestApp(BatchModule, {http: false});
await ctx.get(NightlyBatchRunner).execute();
```

### 3. E2E / 統合テストハーネス（`@stardustsorcery/nestjs-lib-appcore/testing`）

```ts
import {Test} from '@nestjs/testing';
import {createNestTestApp} from '@stardustsorcery/nestjs-lib-appcore/testing';
import {afterEach, describe, expect, it} from 'vitest';
import {AppModule} from './app.module.js';

describe('Order API E2E', () => {
  let closeApp: (() => Promise<void>) | undefined;

  afterEach(async () => {
    if (closeApp !== undefined) {
      await closeApp();
      closeApp = undefined;
    }
  });

  it('serves /livez and /api endpoints with identical bootstrap configuration', async () => {
    const builder = Test.createTestingModule({imports: [AppModule]});
    const testApp = await createNestTestApp(builder);
    closeApp = testApp.close;

    const livez = await testApp.fetch('/livez');
    expect(livez.status).toBe(200);
    expect(livez.headers.get('x-request-id')).toBeTruthy();
  });
});
```

## 主なエクスポート一覧

### `@stardustsorcery/nestjs-lib-appcore`（`.`）

| シンボル                                                                 | 用途                                                                                                                  |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `AppCoreModule` / `APP_CORE_MODULE_OPTIONS`                              | `LoggingModule` + `RequestContextModule` + `HealthModule` + `AppLifecycleService` を統合構成する動的モジュール        |
| `AppLifecycleService`                                                    | `isShuttingDown()` およびグレースフル終了 `requestShutdown(reason?)` を提供する DI サービス                           |
| `startNestApp` / `createNestApp` / `configureNestApp`                    | HTTP モードおよび `{ http: false }` ヘッドレスモード両対応の統一ブートストラップ・初期化ランナー                      |
| `RequestContextModule` / `REQUEST_CONTEXT_MODULE_OPTIONS`                | HTTP `x-request-id` & W3C `traceparent` 抽出・`X-Request-Id`（`RESPONSE_REQUEST_ID_HEADER`）応答ヘッダ付与モジュール  |
| `ensureHttpRequestContext` / `runInHttpRequestContext`                   | HTTP リクエスト／レスポンスから `RequestContext` を解決して `nestjs-lib-common` の `AsyncLocalStorage` で実行する補助 |
| `HealthModule` / `HealthStateService` / `HEALTH_MODULE_OPTIONS`          | `/livez`・`/readyz`・`/startupz` プローブ、Express マウントパス登録、動的 UP/DOWN 状態・`SIGTERM` ドレイン制御        |
| `HealthCheckService` / `HealthIndicatorService` / `HealthCheckResult` 等 | `@nestjs/terminus` の主要ヘルスチェックサービス・型定義                                                               |
| `AppCoreOptions` / `StartNestAppOptions` / `CreateNestAppOptions` 等     | `AppCoreModule` および各ブートストラップランナーの構成オプション型                                                    |

### `@stardustsorcery/nestjs-lib-appcore/testing`（`./testing`）

| シンボル                                                      | 用途                                                                                                                       |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `createNestTestApp`                                           | ルートモジュールまたは `TestingModuleBuilder` から `configureNestApp` 適用済みのエフェメラル HTTP テスト環境を起動する関数 |
| `NestTestApp` / `CreateNestTestAppOptions` / `NestTestTarget` | `{ app, baseUrl, fetch, close }` 戻り値型およびテストアプリ起動オプション型                                                |
