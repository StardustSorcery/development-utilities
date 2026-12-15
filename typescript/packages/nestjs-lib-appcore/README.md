# `@stardustsorcery/nestjs-lib-appcore`

プロトコル非依存（REST / tRPC / ワーカー併設 HTTP 等）の NestJS アプリケーション基盤パッケージです。`@nestjs/terminus`（v11）をベースに、Kubernetes Liveness（`/livez`）・Readiness（`/readyz`）プローブエンドポイントと、アプリ内から動的に UP / DOWN を切り替えられる `HealthStateService` を提供します。

## インストール

```bash
pnpm add @stardustsorcery/nestjs-lib-appcore @nestjs/terminus
```

Peer dependencies: `@nestjs/common`（`^11 || ^12`）, `@nestjs/core`（`^11 || ^12`）, `@nestjs/terminus`（`^11 || ^12`）, `express`（`^4.18 || ^5`）, `rxjs`（`^7.1`）

## 提供機能

### 1. Kubernetes Liveness / Readiness プローブとアプリ内からの UP / DOWN 制御（`HealthModule`, `HealthStateService`）

- **グローバルプレフィックス非依存・Swagger 非汚染**: `app.setGlobalPrefix('api')` を設定していても、常にルートパス（既定 `/livez` と `/readyz`）にマウントされ、公開 OpenAPI ドキュメントにも混入しません。また `@nestjs/swagger` に依存しないため tRPC 単体アプリでも利用できます。
- **`HealthStateService`**: DI コンテナから任意のサービスへ注入し、`setReadinessDown('draining')` / `setReadinessUp()` や `setLivenessDown(...)` / `setLivenessUp()` で動的に `200 OK` / `503 Service Unavailable` を切り替えられます。
- **グレースフルシャットダウン対応**: `app.enableShutdownHooks()` と `gracefulShutdownTimeoutMs` を組み合わせることで、`SIGTERM` 受信時に `@nestjs/terminus` が `503 (shutting_down)` を返しながらトラフィックドレインを待機します。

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
    this.healthState.setReadinessUp();
  }
}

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

### エクスポート一覧

| シンボル                                             | 用途                                                                             |
| ---------------------------------------------------- | -------------------------------------------------------------------------------- |
| `HealthModule`                                       | `register` / `registerAsync` で `/livez`・`/readyz` をマウントする動的モジュール |
| `HealthStateService` / `HealthStateMetadata`         | アプリ内から Liveness / Readiness の UP・DOWN 状態を動的に制御する DI サービス   |
| `HEALTH_MODULE_OPTIONS`                              | モジュールオプション注入用の Symbol トークン                                     |
| `HealthModuleOptions` / `HealthModuleAsyncOptions`   | `HealthModule.register` / `registerAsync` のオプション型                         |
| `HealthIndicatorsOption` / `HealthIndicatorsFactory` | カスタム `HealthIndicatorFunction` 群または DI ファクトリの型定義                |
| `HealthIndicatorService` / `HealthCheckService` 他   | `@nestjs/terminus` の主要サービスおよび結果型の再エクスポート                    |
