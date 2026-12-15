# `@stardustsorcery/nestjs-lib-appcore`

プロトコル非依存（REST / tRPC / ワーカー併設 HTTP 等）の NestJS アプリケーション基盤パッケージです。`@nestjs/terminus`（v11 / v12）をベースに、Kubernetes Liveness（`/livez`）・Readiness（`/readyz`）プローブエンドポイントと、アプリ内から動的に UP / DOWN を切り替えられる `HealthStateService` を提供します。

## インストール

```bash
pnpm add @stardustsorcery/nestjs-lib-appcore @nestjs/terminus
```

Peer dependencies: `@nestjs/common`（`^11 || ^12`）, `@nestjs/core`（`^11 || ^12`）, `@nestjs/terminus`（`^11 || ^12`）, `express`（`^4.18 || ^5`）, `rxjs`（`^7.1`）

## 提供機能

### Kubernetes Liveness / Readiness プローブとアプリ内からの UP / DOWN 制御（`HealthModule`, `HealthStateService`）

- **グローバルプレフィックス非依存・Swagger 非汚染**: Express HTTP アダプタ（`@nestjs/platform-express`）上に直接ルートを登録するため、`app.setGlobalPrefix('api')` を設定していても常にルートパス（既定 `/livez` と `/readyz`、`livenessPath` / `readinessPath` で個別変更可）にマウントされ、公開 OpenAPI ドキュメントにも混入しません。また `@nestjs/swagger` に依存しないため tRPC 単体アプリでも利用できます。
- **HTTP サーバーなし環境の自動スキップ**: CLI やワーカー等のスタンドアロン `ApplicationContext`（HTTP アダプタ不在時）ではルートマウントを安全にスキップします（一方、Fastify 等の非 Express HTTP アダプタ環境では起動時に明示エラーを送出します）。
- **`HealthStateService`**: DI コンテナから任意のサービスへ注入し、`setReadinessDown(details?)` / `setReadinessUp(details?)` や `setLivenessDown(details?)` / `setLivenessUp(details?)`（引数にはメッセージ文字列または `HealthStateMetadata` オブジェクトを指定可）で動的に `200 OK` / `503 Service Unavailable` を切り替えられます。現在状態の参照（`isLivenessUp()` / `isReadinessUp()`）や、起動時初期状態の指定（`initialLiveness` / `initialReadiness`、例: ウォームアップ完了まで `initialReadiness: 'down'`）にも対応しています。
- **グレースフルシャットダウン対応**: ブートストラップ側で `app.enableShutdownHooks()` を有効化し `gracefulShutdownTimeoutMs`（既定 `0`）に正のミリ秒数を設定することで、`SIGTERM` 受信時に `@nestjs/terminus` がプローブ応答を `503 (shutting_down)` に切り替えつつ指定時間トラフィックドレインを待機します。

```ts
import {Injectable, Module} from '@nestjs/common';
import {
  HealthIndicatorService,
  HealthModule,
  HealthStateService,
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
  constructor(private readonly healthState: HealthStateService) {}

  enterMaintenance(): void {
    // /readyz が 503 を返し、k8s Service の転送対象から切り離される（/livez は 200 のまま維持）
    this.healthState.setReadinessDown('maintenance-mode');
  }

  exitMaintenance(): void {
    this.healthState.setReadinessUp({recoveredAt: new Date().toISOString()});
  }
}

// ※ main.ts 側で `app.enableShutdownHooks()` を呼び出すことで SIGTERM ドレイン待機が有効化されます
@Module({
  imports: [
    HealthModule.register({
      isGlobal: true,
      gracefulShutdownTimeoutMs: 5000,
      readinessIndicators: {
        useFactory: (db: DatabaseHealthIndicator) => [() => db.check()],
        inject: [DatabaseHealthIndicator],
      },
    }),
  ],
  providers: [DatabaseHealthIndicator, MaintenanceCoordinator],
})
export class AppModule {}
```

非同期構成が必要な場合は `HealthModule.registerAsync({ isGlobal, imports, inject, useFactory, extraProviders })` を利用できます。

### エクスポート一覧

| シンボル                                                                      | 用途                                                                                       |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `HealthModule`                                                                | `register` / `registerAsync` で `/livez`・`/readyz` をマウントする動的モジュール           |
| `HealthStateService`                                                          | アプリ内から Liveness / Readiness の UP・DOWN 状態を設定・参照する DI サービス             |
| `HealthStateMetadata`                                                         | `set*Up` / `set*Down` に付与できる追加メタデータ型（予約キー `status` を除外したレコード） |
| `HEALTH_MODULE_OPTIONS`                                                       | モジュールオプション注入用の Symbol トークン                                               |
| `HealthModuleOptions` / `HealthModuleAsyncOptions`                            | `HealthModule.register` / `registerAsync` のオプション型                                   |
| `HealthIndicatorsOption` / `HealthIndicatorsFactory`                          | カスタム `HealthIndicatorFunction` 配列または DI ファクトリの型定義                        |
| `HealthErrorLogStyle`                                                         | エラーログ出力形式型（`'json' \| 'pretty'`、既定 `'json'`）                                |
| `HealthCheckService` / `HealthIndicatorService`                               | `@nestjs/terminus` のヘルスチェック実行・インジケータ生成サービスの再エクスポート          |
| `HealthCheckResult` / `HealthCheckStatus`                                     | `@nestjs/terminus` のヘルスチェック全体結果・ステータス型の再エクスポート                  |
| `HealthIndicatorFunction` / `HealthIndicatorResult` / `HealthIndicatorStatus` | `@nestjs/terminus` の個別インジケータ関数・結果・ステータス型の再エクスポート              |
