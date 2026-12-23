# `@stardustsorcery/nestjs-lib-trpc`

Clean Architecture 準拠の 5 カテゴリ（4 レイヤー）命名体系の **L3b `{framework}-lib-{stack}`** に位置づく、**`@stardustsorcery/nestjs-lib-appcore` への依存ゼロ**の NestJS 向け tRPC v11 統合パッケージです。

本番コンテナの依存最小化と Clean Architecture のレイヤー分離（`infra` 層の外向きクライアントと `presentation` 層の内向きサーバー）を両立するため、**ルート `.` バレルを持たず、2 つの明示的なサブパス（`./client` と `./server`）のみを公開**します。

- **`@stardustsorcery/nestjs-lib-trpc/client`（`infra` 層向け外向き tRPC クライアント）**:
  - マルチテナント安全な既定 `batch: false`（`httpLink`）により、並行リクエスト間での `x-request-id` や認証ヘッダの混線を防止します（単一テナント CLI / ワーカーでは `batch: true` オプトイン可）。
  - **ゼロ設定の相関 ID 自動伝播**: `resolveRequestId` は既定で `@stardustsorcery/nestjs-lib-common` の `getRequestId` に結線されており、`AsyncLocalStorage` 上の `requestId` を送信 `x-request-id` ヘッダへ自動付与します（外部サードパーティ送信時などは `resolveRequestId: false` で無効化可）。
  - `TrpcClientModule.register` / `registerAsync`、`TRPC_CLIENT_TOKEN`、`createTrpcClientToken`、`@InjectTrpcClient()`、`extractTrpcClientErrorData` を提供します。
- **`@stardustsorcery/nestjs-lib-trpc/server`（`presentation` 層向け内向き tRPC サーバーアダプタ）**:
  - `TrpcModule.forRoot` / `forRootAsync` により、[`@stardustsorcery/lib-trpc`](../lib-trpc/README.md) のスタブ契約ルーターへ DI 管理のハンドラと `TrpcContextFactory` を注入して Express へマウントします。
  - `@stardustsorcery/lib-common` の `BaseError` 12 カテゴリに加え、NestJS `HttpException`（`Guard` 等からの送出や `Retry-After` を含む）を `TRPCError` へ自動変換し、5xx エラー時は `@Optional() @Inject(LOGGER_TOKEN)`（未登録時は `@nestjs/common` `Logger` へフォールバック）へ構造化属性 + `{ error }` 付きで自動記録します。
  - `@stardustsorcery/nestjs-lib-common` の `RequestContextService` と自動連携し、`AppCoreModule` なしのスタンドアロン構成時でも HTTP `x-request-id` / `traceparent` フォールバック解決と `X-Request-Id` 応答ヘッダ返却を行います。
  - `/trpc` 専用の JSON ボディパーサ分離（不正 JSON -> `PARSE_ERROR`、過大ペイロード -> `PAYLOAD_TOO_LARGE`）および `Symbol.for('@stardustsorcery/nestjs-express-mounts')` へのマウントパス登録により、`@stardustsorcery/nestjs-lib-rest` の `ProblemDetailsExceptionFilter` と設定なしで安全に共存します。

## 責務境界（やること・やらないこと）

| やること（`nestjs-lib-trpc` の責務）                                                                                        | やらないこと（他パッケージ・アプリ層の責務）                                                                       |
| --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `./client`: `TrpcClientModule`・`createNestTrpcClient`（既定 `batch: false` / `getRequestId` 自動伝播）の提供               | ルート `.` バレルの公開（`@trpc/client` 未導入の純粋サーバーや `express` 未導入のワーカーでの解決失敗を防ぐため）  |
| `./server`: `TrpcModule` による契約ルーター実装注入・Express マウント・`BaseError` / `HttpException` 自動変換・5xx ログ記録 | `@stardustsorcery/nestjs-lib-appcore` への依存（`nestjs-lib-common` と `Symbol.for` レジストリのみで疎結合に協調） |
| `/trpc` マウントパスの `Symbol.for('@stardustsorcery/nestjs-express-mounts')` 登録と専用 JSON ボディエラー分離              | `@stardustsorcery/lib-common`・`@stardustsorcery/lib-trpc`・`@trpc/client` の再エクスポート（`export *` 禁止）     |

## インストール

```bash
# サーバーのみ利用する場合（@trpc/client 不要）
pnpm add @stardustsorcery/nestjs-lib-trpc @stardustsorcery/nestjs-lib-common @stardustsorcery/lib-trpc @stardustsorcery/lib-common @trpc/server express

# クライアントのみ利用する場合（@nestjs/core・express 不要）
pnpm add @stardustsorcery/nestjs-lib-trpc @stardustsorcery/nestjs-lib-common @stardustsorcery/lib-trpc @stardustsorcery/lib-common @trpc/client @trpc/server
```

- 必須 `peerDependencies`: `@nestjs/common`, `@stardustsorcery/lib-common`, `@stardustsorcery/lib-trpc`, `@stardustsorcery/nestjs-lib-common`, `@trpc/server`, `reflect-metadata`
- 任意 `peerDependencies`（`peerDependenciesMeta` `optional: true`）:
  - `./client` 利用時: `@trpc/client`
  - `./server` 利用時: `@nestjs/core`, `express`

---

## 1. サーバー統合（`@stardustsorcery/nestjs-lib-trpc/server`）

```ts
import {Injectable, Module} from '@nestjs/common';
import {
  bindHandlerMethod,
  createTrpcErrorFormatter,
  stubQuery,
} from '@stardustsorcery/lib-trpc';
import {RequestContextService} from '@stardustsorcery/nestjs-lib-common';
import {
  TrpcModule,
  type CreateExpressContextOptions,
  type TrpcContextFactory,
} from '@stardustsorcery/nestjs-lib-trpc/server';
import {initTRPC} from '@trpc/server';
import {z} from 'zod';

export interface AppTrpcContext {
  readonly requestId: string;
}

const t = initTRPC.context<AppTrpcContext>().create({
  allowOutsideOfServer: true,
  errorFormatter: createTrpcErrorFormatter<AppTrpcContext>(),
});

export const appContractRouter = t.router({
  ping: stubQuery(t.procedure.output(z.object({ok: z.literal(true)}))),
});
export type AppRouter = typeof appContractRouter;

@Injectable()
export class AppTrpcContextFactory implements TrpcContextFactory<AppTrpcContext> {
  constructor(private readonly requestContext: RequestContextService) {}

  create({res}: CreateExpressContextOptions): AppTrpcContext {
    return {
      requestId:
        this.requestContext.getRequestId() ??
        String(res.getHeader('X-Request-Id')),
    };
  }
}

@Injectable()
export class PingTrpcHandler {
  ping() {
    return {ok: true as const};
  }
}

@Module({
  imports: [
    TrpcModule.forRoot({
      path: '/trpc', // 既定 '/trpc'（Express マウントレジストリへ自動登録）
      router: appContractRouter,
      contextFactory: AppTrpcContextFactory,
      handlers: {
        useFactory: (pingHandler: PingTrpcHandler) => ({
          ping: bindHandlerMethod(pingHandler, 'ping'),
        }),
        inject: [PingTrpcHandler],
      },
      extraProviders: [AppTrpcContextFactory, PingTrpcHandler],
    }),
  ],
})
export class PresentationTrpcModule {}
```

---

## 2. クライアント統合（`@stardustsorcery/nestjs-lib-trpc/client`）

`createNestTrpcClient` / `TrpcClientModule` は既定で `@stardustsorcery/nestjs-lib-common` の `getRequestId` を参照するため、追加設定なしで現在のリクエスト相関 ID を下流 tRPC サービスへ伝播します。

```ts
import {Injectable, Module} from '@nestjs/common';
import {
  InjectTrpcClient,
  TrpcClientModule,
  createTrpcClientToken,
  extractTrpcClientErrorData,
} from '@stardustsorcery/nestjs-lib-trpc/client';
import type {TRPCClient} from '@trpc/client';
import type {AppRouter} from './contracts/app-router.js';

export const INVENTORY_TRPC_CLIENT = createTrpcClientToken('inventory');

@Injectable()
export class InventoryGateway {
  constructor(
    @InjectTrpcClient(INVENTORY_TRPC_CLIENT)
    private readonly client: TRPCClient<AppRouter>,
  ) {}

  async checkHealth(): Promise<boolean> {
    try {
      const res = await this.client.ping.query();
      return res.ok;
    } catch (error: unknown) {
      const data = extractTrpcClientErrorData(error);
      if (data?.retryable === true) {
        return false;
      }
      throw error;
    }
  }
}

@Module({
  imports: [
    TrpcClientModule.register<AppRouter>({
      token: INVENTORY_TRPC_CLIENT,
      url: 'http://inventory-api.internal:3000/trpc',
      // 既定: batch: false (httpLink), resolveRequestId: getRequestId
      // 非 HTTP バックグラウンドジョブ時にも UUID v4 を採番したい場合は true:
      generateFallbackRequestId: true,
      // 外部サービス向けに x-request-id 自動送信を無効化する場合は resolveRequestId: false
    }),
  ],
  providers: [InventoryGateway],
  exports: [InventoryGateway],
})
export class InventoryInfraModule {}
```

## 主なエクスポート一覧

### `@stardustsorcery/nestjs-lib-trpc/client`

| シンボル                                                 | 用途                                                                                                                 |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `TrpcClientModule`                                       | `register` / `registerAsync`（既定 `token: TRPC_CLIENT_TOKEN`, `isGlobal: false`）を提供する動的モジュール           |
| `TRPC_CLIENT_TOKEN` / `createTrpcClientToken`            | 既定のクライアント DI トークンおよび複数下流サービス用の名前付き `Symbol.for` トークン生成関数                       |
| `InjectTrpcClient` / `resolveClientInjectionToken`       | `TRPCClient<TRouter>` 注入デコレータおよびトークン検証ヘルパー                                                       |
| `createNestTrpcClient` / `validateNestTrpcClientOptions` | 既定 `batch: false`（`httpLink`）・既定 `resolveRequestId: getRequestId` 付きの `TRPCClient<TRouter>` 生成・検証関数 |
| `extractTrpcClientErrorData`                             | `TRPCClientError` から `@stardustsorcery/lib-trpc` の `StandardTrpcErrorData` を構造検証付きで抽出する関数           |
| `NestTrpcClientOptions` / `TrpcClientModuleOptions` 等   | URL モード／カスタム `links` モードのクライアント設定型および同期・非同期モジュール設定型                            |

### `@stardustsorcery/nestjs-lib-trpc/server`

| シンボル                                                          | 用途                                                                                                           |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `TrpcModule` / `TRPC_MODULE_OPTIONS`                              | `forRoot` / `forRootAsync` で tRPC ルーター実装を DI 解決し Express へマウントする動的モジュール               |
| `TrpcContextFactory` / `CreateExpressContextOptions`              | リクエストごとの tRPC コンテキスト生成インターフェースおよび Express アダプタ引数型                            |
| `createNestTrpcErrorMapper` / `mapNestExceptionToTrpcError`       | `BaseError` + NestJS `HttpException`（`Retry-After` 含む）を `TRPCError` へ変換するマッパー関数群              |
| `mapHttpExceptionToTrpcError` / `httpStatusToTrpcCode`            | HTTP ステータスコードから `TRPC_ERROR_CODE_KEY` へのマッピング関数および定数 `HTTP_STATUS_TO_TRPC_CODE`        |
| `createTrpcExpressErrorMiddleware` / `resolveTrpcMountPath`       | `/trpc` 専用 JSON パースエラー分離ミドルウェアおよび静的マウントパス検証（既定 `DEFAULT_TRPC_PATH = '/trpc'`） |
| `TrpcOptions` / `TrpcModuleOptions` / `TrpcModuleAsyncOptions` 等 | `TrpcModule` の同期・非同期構成オプション・ハンドラファクトリ型                                                |
