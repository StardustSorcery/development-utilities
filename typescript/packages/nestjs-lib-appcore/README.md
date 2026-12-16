# `@stardustsorcery/nestjs-lib-appcore`

プロトコル非依存（REST / tRPC / ワーカー併設 HTTP 等）の NestJS アプリケーション基盤パッケージです。

- **リクエスト相関コンテキスト（`RequestContextModule`, `RequestContextService`）**: `node:async_hooks` の `AsyncLocalStorage` を基盤に、`x-request-id` のサニタイズ（ログ注入・ヘッダインジェクション防止）・UUID v4 自動採番・`X-Request-Id` レスポンスヘッダ返却・全非同期呼び出しツリーへの `requestId` 伝播を提供します。
- **相関 ID 自動付与ロガー（`AppCoreLogger`, `formatErrorForLog`）**: NestJS 標準 `ConsoleLogger`（v11 JSON 構造化出力対応）を拡張し、`AsyncLocalStorage` 上の `requestId` を全ログへ自動付与します。
- **Kubernetes ヘルスプローブ & グレースフルシャットダウン（`HealthModule`, `HealthStateService`）**: `@nestjs/terminus` をベースに Liveness（`/livez`）・Readiness（`/readyz`）・Startup（`/startupz`）プローブと動的 UP / DOWN 制御、OS シグナル受信時のドレイン待機（ドレイン中は `/readyz` のみ `503 shutting_down` に切り替え、`/livez` は `200 OK` を維持）を提供します。
- **プロトコル横断 HTTP 補助ユーティリティ（`src/http/`）**: NestJS `HttpException` 正規化（`inspectHttpException`）、Express `body-parser` エラー分類（`classifyBodyParserError`）、マウントパス検証・衝突検知（`resolveStaticMountPath`, `claimExpressMountPaths`）を REST / tRPC アダプタ間で共通化します。
- **統合コアモジュール（`AppCoreModule`）**: 上記基盤を単一の `AppCoreModule.forRoot(...)` / `forRootAsync(...)` で一括構成できます（個別モジュールの単独利用も可能）。

## 責務境界（やること・やらないこと）

| やること（`nestjs-lib-appcore` の責務）                                                  | やらないこと（他パッケージ・アプリ層の責務）                                              |
| ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Express ルート層での `x-request-id` 検証・採番・`X-Request-Id` 応答ヘッダ付与            | REST RFC 9457 `application/problem+json` 変換・Zod パイプ（`nestjs-lib-appcore-rest`）    |
| `AsyncLocalStorage` によるプロトコル横断リクエストコンテキスト伝播（CLI / ジョブ対応含） | OpenAPI / Swagger ドキュメント生成（`nestjs-lib-appcore-rest`）                           |
| `requestId` 自動付与の NestJS `LoggerService`（`AppCoreLogger`）                         | tRPC ルーターマウント・`TRPCError` 変換（`lib-trpc` / `nestjs-lib-appcore-trpc`）         |
| Kubernetes `/livez`・`/readyz`・`/startupz` プローブとシャットダウンドレイン制御         | 認証・認可（JWT / RBAC）や DB・キャッシュ等の具体的な接続実装（各アプリケーションコード） |
| NestJS `HttpException` / `body-parser` エラーのトランスポート中立な構造解析              | アプリケーション固有のビジネスエラー定義                                                  |

## インストール

```bash
pnpm add @stardustsorcery/nestjs-lib-appcore @stardustsorcery/lib-common @nestjs/terminus
```

Peer dependencies: `@stardustsorcery/lib-common`（`^1.0.0`）, `@nestjs/common`（`^11.0.0 || ^12.0.0`）, `@nestjs/core`（`^11.0.0 || ^12.0.0`）, `@nestjs/terminus`（`^11.0.0 || ^12.0.0`）, `reflect-metadata`（`^0.2.0`）, `express`（`^4.18.0 || ^5.0.0`, optional）

> アプリケーションコードで `BaseError` サブクラスや相関 ID ユーティリティを利用する場合は [`@stardustsorcery/lib-common`](../lib-common/README.md) から直接 import し、`lib-common` の構造化ロガー（OpenTelemetry Logs Data Model NDJSON 等）を NestJS DI へ統合したい場合は [`@stardustsorcery/nestjs-lib-common`](../nestjs-lib-common/README.md) を併用できます。

## クイックスタート（`AppCoreModule`）

```ts
import {Injectable, Logger, Module} from '@nestjs/common';
import {NestFactory} from '@nestjs/core';
import {
  AppCoreLogger,
  AppCoreModule,
  HealthIndicatorService,
  HealthStateService,
  RequestContextService,
} from '@stardustsorcery/nestjs-lib-appcore';

@Injectable()
export class DatabaseHealthIndicator {
  constructor(
    private readonly healthIndicatorService: HealthIndicatorService,
  ) {}

  check() {
    return this.healthIndicatorService.check('database').up();
  }
}

@Injectable()
export class MaintenanceCoordinator {
  private readonly logger = new Logger(MaintenanceCoordinator.name);

  constructor(
    private readonly healthState: HealthStateService,
    private readonly requestContext: RequestContextService,
  ) {}

  enterMaintenance(): void {
    this.logger.warn(
      `Entering maintenance (req=${this.requestContext.getRequestId() ?? 'system'})`,
    );
    // /readyz が 503 を返し k8s Service の転送対象から切り離される（/livez は 200 OK を維持）
    this.healthState.setReadinessDown('maintenance-mode');
  }
}

@Module({
  imports: [
    AppCoreModule.forRoot({
      health: {
        gracefulShutdownTimeoutMs: 5000,
        readinessIndicators: {
          useFactory: (db: DatabaseHealthIndicator) => [() => db.check()],
          inject: [DatabaseHealthIndicator],
        },
      },
    }),
  ],
  providers: [DatabaseHealthIndicator, MaintenanceCoordinator],
})
export class AppModule {}

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, {bufferLogs: true});
  app.useLogger(app.get(AppCoreLogger));
  app.enableShutdownHooks();
  app.setGlobalPrefix('api');
  await app.listen(3000);
}
```

## 個別機能の詳細

### 1. リクエスト相関コンテキスト（`RequestContextModule`, `RequestContextService`）

- **`app.setGlobalPrefix('api')` 非依存 & `express.json()` ストリーム安全性**: `ExpressAdapter` の最上位リクエストフック（既存の `onRequestHook` がある場合はチェーン実行）で `AsyncLocalStorage` を開始し、`AsyncResource` で `req` / `res` の `EventEmitter` をバインドするため、REST（`/api/*`）・tRPC（`/trpc/*`）・ヘルスプローブ・`404`・JSON ボディストリーム受信後のハンドラすべてで同一の `requestId` が維持されます。
- **インジェクション耐性**: 受信 `x-request-id` は `^[A-Za-z0-9._:-]{1,128}$`（`maxRequestIdLength` 変更可）を満たす場合のみ採用され、未指定・空白・改行／制御文字混入・長大ヘッダは安全に破棄して新しい UUID v4 を採番し、`X-Request-Id` レスポンスヘッダへエコーします。
- **非 HTTP タスク対応**: バッチ・CLI・メッセージコンシューマでは `requestContextService.run({ requestId: '...' }, async () => { ... })`（または関数 `runWithRequestContext`）で同じコンテキストを開始できます。

### 2. 構造化ロガー（`AppCoreLogger`）

- `NODE_ENV === 'production'` 時は既定で 1 行 JSON 出力（`json: true`）、開発・テスト時はテキスト出力（標準 `ConsoleLoggerOptions` で設定可）として動作します。
- `app.useLogger(app.get(AppCoreLogger))` を設定すると、アプリ内のすべての `new Logger(MyService.name)` 出力に `requestId` が自動付与されます。

### 3. Kubernetes Liveness / Readiness / Startup プローブ（`HealthModule`, `HealthStateService`）

- **グローバルプレフィックス非依存・Swagger 非汚染・REST 例外フィルタ非干渉**: Express アダプタへ直接ルート（既定 `/livez`・`/readyz`・`/startupz`、`startupPath: false` で Startup 無効化可）を登録するため、`app.setGlobalPrefix('api')` や公開 OpenAPI ドキュメント、REST 用グローバル `APP_FILTER`（RFC 9457 `application/problem+json`）の影響を受けません。
- **Kubernetes 準拠のシャットダウンドレイン**: OS シグナル受信時（`BeforeApplicationShutdown`）、即座に `HealthStateService.isReadinessUp()` を `false`・`/readyz` を `503 (shutting_down)` に切り替えつつ、**`/livez` は `200 OK` を維持**したまま `gracefulShutdownTimeoutMs` 待機します。プログラム的な `await app.close()`（OS シグナルなし）では待機をスキップするため、テスト実行を遅延させません。
- **注意（Liveness 設計原則）**: `livenessIndicators` に DB・外部 API 等のネットワーク依存チェックを登録しないでください（一時的な下流障害で全 Pod が再起動ループに陥ります）。外部依存の接続確認は必ず `readinessIndicators` に登録してください。

## 主なエクスポート一覧

| シンボル                                                                                     | 用途                                                                                                                                                                    |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AppCoreModule` / `AppCoreOptions` / `AppCoreModuleOptions` / `AppCoreModuleAsyncOptions`    | `RequestContextModule` + `HealthModule` + `AppCoreLogger` の統合動的モジュール                                                                                          |
| `RequestContextModule` / `RequestContextService` / `RequestContextOptions`                   | `AsyncLocalStorage` リクエストコンテキストと `X-Request-Id` 検証・応答ヘッダ付与                                                                                        |
| `getRequestContext` / `getRequestId` / `runWithRequestContext`                               | DI なしでも現在の `RequestContext` / `requestId` を参照・開始できる関数群                                                                                               |
| `ensureHttpRequestContext` / `runInHttpRequestContext`                                       | 下流 HTTP アダプタ（REST / tRPC）でのリクエストコンテキスト保証・実行ヘルパー                                                                                           |
| `RESPONSE_REQUEST_ID_HEADER`                                                                 | HTTP レスポンスへ相関 ID をエコーする際の標準ヘッダ名定数（`'X-Request-Id'`）                                                                                           |
| `REQUEST_ID_HEADER` / `resolveRequestId` / `RequestContext` 等（`1.x` 互換限定エクスポート） | `RequestContextService` シグネチャと直結する `lib-common` 相関 ID 型・関数の限定再エクスポート（新規コードでは `@stardustsorcery/lib-common` からの直接 import を推奨） |
| `AppCoreLogger` / `AppCoreLoggerOptions` / `formatErrorForLog`                               | `requestId` 自動付与対応の NestJS `ConsoleLogger` 拡張ロガーと例外ログ整形関数                                                                                          |
| `HealthModule` / `HealthStateService` / `HealthOptions` 等                                   | `/livez`・`/readyz`・`/startupz` プローブと動的ヘルス状態・ドレイン制御                                                                                                 |
| `inspectHttpException` / `isTerminusHealthCheckResult` / `isTerminusHealthCheckException`    | NestJS `HttpException` のトランスポート中立構造解析と Terminus `503` 応答判定                                                                                           |
| `classifyBodyParserError` / `formatRetryAfterHeader`                                         | Express `body-parser` エラー分類と `Retry-After` ヘッダ値整形                                                                                                           |
| `resolveStaticMountPath` / `claimExpressMountPaths`                                          | Express 静的マウントパス検証と同一インスタンス上のパス衝突検知                                                                                                          |
| `HealthCheckService` / `HealthIndicatorService` / `HealthCheckResult` 等                     | `@nestjs/terminus` の主要サービス・型定義の再エクスポート                                                                                                               |
