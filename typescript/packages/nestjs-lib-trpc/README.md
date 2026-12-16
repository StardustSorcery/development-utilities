# `@stardustsorcery/nestjs-lib-trpc`

6 カテゴリ命名体系の `{framework}-lib-{stack}` に位置づく、NestJS アプリケーション（BFF・マイクロサービス間通信・バックグラウンドワーカー・CLI 等）向けの型安全 tRPC v11 クライアント DI ラッパーパッケージです。[`@stardustsorcery/lib-trpc`](../lib-trpc/README.md) で定義した契約ルーター型（`AppRouter`）と `@trpc/client` v11（`routerType<TRouter>()` 方式）を接続し、マルチテナント安全な既定トランスポート・複数クライアント DI 管理・リクエスト相関 ID（`x-request-id`）伝播・標準エラーデータ抽出を提供します。

- **マルチテナント安全な既定トランスポート（既定 `batch: false` / `httpLink`）**: `@trpc/client` の `httpBatchLink` は内部 `dataLoader` によって同一イベントループ tick 内の呼び出しをプロセス横断で 1 本の HTTP リクエストへ合流させ、`headers()` もバッチ単位で 1 度しか評価しません。NestJS DI シングルトンの `TRPCClient` でこれを既定にすると、同時到着した別ユーザーのリクエスト同士が同一バッチに混在し、`AsyncLocalStorage` 上の `x-request-id` や認証ヘッダが他リクエストへ漏洩・混線するリスクが生じます。そのため `createNestTrpcClient` は **呼び出し元の `AsyncLocalStorage` コンテキスト内でリクエストごとに `headers()` を同期評価する `httpLink`（`batch: false`）を既定** とし、単一テナントの CLI / バッチワーカー等でのみ明示的なオプトイン（`batch: true` または `batch: { maxURLLength?, maxItems? }`）で `httpBatchLink` を有効化できる設計としています。
- **NestJS DI 統合と複数クライアント衝突防止（`TrpcClientModule`, `TRPC_CLIENT_TOKEN`, `createTrpcClientToken`, `@InjectTrpcClient()`）**: `TrpcClientModule.register` / `registerAsync`（`useFactory` / `useClass` / `useExisting` 排他検証付き）を提供。名前付きトークン生成（`createTrpcClientToken('users')` 等）と `registerAsync` 呼び出しごとの一意な内部オプション `Symbol` により、単一 `AppModule` 内に複数の下流サービス向け tRPC クライアント（複数とも `isGlobal: true` の場合を含む）をプロバイダ衝突なく登録できます。
- **リクエスト相関 ID 伝播（`resolveRequestId` / `generateFallbackRequestId`）**: [`@stardustsorcery/lib-common`](../lib-common/README.md) の `sanitizeRequestId` / `generateRequestId` / `REQUEST_ID_HEADER` を用い、[`@stardustsorcery/nestjs-lib-appcore`](../nestjs-lib-appcore/README.md) の `getRequestId()` 等から現在の相関 ID を安全に解決して送信ヘッダ `x-request-id` へ自動付与します（既存の非空 `x-request-id` ヘッダの上書き防止・`Object.defineProperty` による `__proto__` 汚染防止対応）。
- **型安全な標準エラーデータ抽出（`extractTrpcClientErrorData`）**: `@trpc/client` の `isTRPCClientError` と `@stardustsorcery/lib-trpc` の `isStandardTrpcErrorData` に委譲し、不安全な型アサーションなしで `StandardTrpcErrorData`（`appCode`, `requestId`, `retryable`, `retryAfterSeconds`, `errors` 等）を抽出します。

## 責務境界（やること・やらないこと）

| やること（`nestjs-lib-trpc` の責務）                                                                          | やらないこと（他パッケージ・アプリ層の責務）                                                                 |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `TrpcClientModule.register` / `registerAsync` による型安全 `TRPCClient<TRouter>` の NestJS DI 提供            | `@stardustsorcery/lib-common`・`@stardustsorcery/lib-trpc`・`@trpc/client` の再エクスポート（`export *` 無） |
| 名前付き DI トークン（`TRPC_CLIENT_TOKEN`, `createTrpcClientToken`）と `@InjectTrpcClient()` デコレータの提供 | tRPC サーバーの Express マウント・サーバー側ハンドラ DI 統合（`nestjs-lib-appcore-trpc` の責務）             |
| マルチテナント安全な既定 `httpLink`（`batch: false`）とオプトイン `httpBatchLink`・カスタム `links` 構成      | フレームワーク非依存のスタブ契約ルーター定義・`createTrpcErrorFormatter` 本体（`lib-trpc` の責務）           |
| `resolveRequestId` / `generateFallbackRequestId` による安全な `x-request-id` 送信ヘッダマージ                 | HTTP リクエスト受信時の `AsyncLocalStorage` ライフサイクル管理本体（`nestjs-lib-appcore` の責務）            |
| `extractTrpcClientErrorData(error)` による `StandardTrpcErrorData` の構造検証付き抽出                         | アプリケーション固有の認証トークン取得やサーキットブレーカーポリシー                                         |

## インストール

```bash
pnpm add @stardustsorcery/nestjs-lib-trpc @stardustsorcery/lib-trpc @stardustsorcery/lib-common @trpc/client @trpc/server
```

Peer dependencies: `@nestjs/common`（`^11.0.0 || ^12.0.0`）, `@stardustsorcery/lib-common`（`^1.0.0`）, `@stardustsorcery/lib-trpc`（`^1.0.0`）, `@trpc/client`（`^11.29.0`）, `@trpc/server`（`^11.29.0`）, `reflect-metadata`（`^0.2.0`）

## クイックスタート（単一クライアント構成 & `nestjs-lib-appcore` 相関 ID 伝播）

[`@stardustsorcery/nestjs-lib-appcore`](../nestjs-lib-appcore/README.md) と併用する場合、パッケージ間の直接依存を持つことなく `resolveRequestId: () => getRequestId()` を渡すだけで、受信リクエストの `requestId` を下流 tRPC サービスへの送信 `x-request-id` ヘッダへそのまま伝播できます（非 HTTP ジョブ実行時にも `generateFallbackRequestId: true` で UUID v4 を自動採番できます）。

```ts
import {Injectable, Module} from '@nestjs/common';
import {
  RequestContextModule,
  getRequestId,
} from '@stardustsorcery/nestjs-lib-appcore';
import {
  InjectTrpcClient,
  TrpcClientModule,
  extractTrpcClientErrorData,
} from '@stardustsorcery/nestjs-lib-trpc';
import type {TRPCClient} from '@trpc/client';
import type {AppRouter} from './contracts/app-router.js';

@Injectable()
export class OrderFacadeService {
  constructor(
    @InjectTrpcClient()
    private readonly trpc: TRPCClient<AppRouter>,
  ) {}

  async fetchItem(id: string) {
    try {
      return await this.trpc.items.getById.query({id});
    } catch (error: unknown) {
      const data = extractTrpcClientErrorData(error);
      if (data?.appCode === 'RESOURCE_NOT_FOUND') {
        return undefined;
      }
      throw error;
    }
  }
}

@Module({
  imports: [
    RequestContextModule.forRoot(),
    TrpcClientModule.register<AppRouter>({
      url: 'http://inventory-service.internal:3000/trpc',
      // 既定 batch: false (httpLink) により、並列リクエスト間でのヘッダ混線を防止
      resolveRequestId: () => getRequestId(),
      generateFallbackRequestId: true,
    }),
  ],
  providers: [OrderFacadeService],
})
export class OrderModule {}
```

## 複数下流サービス向け名前付きクライアント & 非同期構成（`createTrpcClientToken` / `registerAsync`）

複数のマイクロサービスを呼び分ける場合は、`createTrpcClientToken(name)` で `Symbol.for` ベースの決定論的トークンを定義し、`TrpcClientModule.registerAsync`（`useFactory` / `useClass` / `useExisting` のいずれか 1 つを排他指定）に `token` を渡します。`registerAsync` は呼び出しごとに独立した内部オプション `Symbol` を生成するため、`isGlobal: true` を含む複数のクライアントモジュールを同一 `AppModule` に並べて登録しても衝突しません。

```ts
import {Injectable, Module} from '@nestjs/common';
import {getRequestId} from '@stardustsorcery/nestjs-lib-appcore';
import {
  InjectTrpcClient,
  TrpcClientModule,
  createTrpcClientToken,
} from '@stardustsorcery/nestjs-lib-trpc';
import type {TRPCClient} from '@trpc/client';
import type {BillingRouter, UsersRouter} from './contracts/index.js';

export const USERS_TRPC_CLIENT = createTrpcClientToken('users');
export const BILLING_TRPC_CLIENT = createTrpcClientToken('billing');

@Injectable()
class UpstreamEndpointsConfig {
  readonly usersUrl = 'http://users-api.internal:3000/trpc';
  readonly billingUrl = 'http://billing-api.internal:3000/trpc';
}

@Injectable()
export class CheckoutOrchestrator {
  constructor(
    @InjectTrpcClient(USERS_TRPC_CLIENT)
    private readonly usersClient: TRPCClient<UsersRouter>,
    @InjectTrpcClient(BILLING_TRPC_CLIENT)
    private readonly billingClient: TRPCClient<BillingRouter>,
  ) {}

  async loadAccountSummary(userId: string) {
    const [user, invoices] = await Promise.all([
      this.usersClient.users.getById.query({id: userId}),
      this.billingClient.invoices.listByUser.query({userId}),
    ]);
    return {user, invoices};
  }
}

@Module({
  imports: [
    TrpcClientModule.registerAsync<UsersRouter>({
      token: USERS_TRPC_CLIENT,
      isGlobal: true,
      useFactory: (config: UpstreamEndpointsConfig) => ({
        url: config.usersUrl,
        resolveRequestId: () => getRequestId(),
      }),
      inject: [UpstreamEndpointsConfig],
      extraProviders: [UpstreamEndpointsConfig],
    }),
    TrpcClientModule.registerAsync<BillingRouter>({
      token: BILLING_TRPC_CLIENT,
      isGlobal: true,
      useFactory: (config: UpstreamEndpointsConfig) => ({
        url: config.billingUrl,
        resolveRequestId: () => getRequestId(),
      }),
      inject: [UpstreamEndpointsConfig],
      extraProviders: [UpstreamEndpointsConfig],
    }),
  ],
  providers: [CheckoutOrchestrator],
})
export class AppModule {}
```

## 個別機能の詳細

### 1. クライアントファクトリ（`createNestTrpcClient`）

DI コンテナ外（スタンドアロンスクリプトや統合テスト等）からも直接利用できる純粋ファクトリ関数であり、2 つの構成モードをサポートします。

- **URL モード（`NestTrpcClientUrlOptions<TRouter>`）**:
  - `url: string | URL`: 空文字・空白のみの文字列には起動時に fail-fast な `RangeError` を送出します。
  - `batch?: boolean | TrpcBatchOptions`: 既定 `false`（`httpLink`）。単一テナント CLI / バッチ処理等でバッチ通信を有効化する場合は `true` または `{ maxURLLength?, maxItems? }`（非正整数・非有限値には `RangeError`）を指定します。
  - `headers?: HTTPHeaders | ((ctx: TrpcClientHeaderContext) => HTTPHeaders | Promise<HTTPHeaders>)`: `httpLink` の単一 `op` と `httpBatchLink` の `opList` を統一した `{ readonly operations: readonly [Operation, ...Operation[]] }` コンテキストを受け取れます。
  - `links?: readonly TRPCLink<TRouter>[]`: 自動生成される終端 HTTP リンクの前に挿入するミドルウェアリンク配列（ロギング・リトライリンク等）。
  - ルーター側の `transformer` 設定有無に応じた `@trpc/client` の条件付き型制約（`HTTPLinkOptions`）をそのままコンパイル時に検査します。
- **カスタム終端リンクモード（`NestTrpcClientCustomLinksOptions<TRouter>`）**:
  - `{ url?: undefined; links: readonly [TRPCLink<TRouter>, ...TRPCLink<TRouter>[]] }` を渡すことで、`splitLink`・カスタムトランスポート・インメモリテストリンク等を自由に構成できます（空配列には `RangeError`）。

### 2. 相関 ID ヘッダ解決と安全なマージ仕様

- `sanitizeRequestId(options.resolveRequestId?.())` が有効な相関 ID を返した場合、または未解決時に `options.generateFallbackRequestId === true` が指定されている場合（`generateRequestId()` で採番）、送信ヘッダへ `x-request-id`（`REQUEST_ID_HEADER`）を自動付与します。
- 呼び出し側の `headers`（プレーンオブジェクト・`Headers` インスタンス・タプル配列のいずれにも対応）に大文字小文字を問わず非空の `x-request-id` が既に設定されている場合は、呼び出し側の値を常に優先し上書きしません。内部のヘッダオブジェクト構築では `Object.defineProperty` を使用して `__proto__` キー混入を防止します。

### 3. 標準エラーペイロード抽出（`extractTrpcClientErrorData`）

- 下流サーバーが [`@stardustsorcery/lib-trpc`](../lib-trpc/README.md)（または [`@stardustsorcery/nestjs-lib-appcore-trpc`](../nestjs-lib-appcore-trpc/README.md)）の `createTrpcErrorFormatter` を使用している場合、`catch (error: unknown)` で捕捉した例外を `extractTrpcClientErrorData(error)` に渡すことで、`isTRPCClientError(error)` かつ `isStandardTrpcErrorData(error.data)` を満たす場合のみ型付けされた `StandardTrpcErrorData`（満たさない場合は `undefined`）を返します。

## 主なエクスポート一覧

| シンボル                                                    | 用途                                                                                                         |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `TrpcClientModule`                                          | `register` / `registerAsync`（既定 `token: TRPC_CLIENT_TOKEN`, `isGlobal: false`）を提供する動的モジュール   |
| `TRPC_CLIENT_TOKEN`                                         | 既定の tRPC クライアント DI トークン（`Symbol.for('@stardustsorcery/nestjs-lib-trpc/TRPC_CLIENT_TOKEN')`）   |
| `createTrpcClientToken` / `resolveClientInjectionToken`     | 複数クライアント構成用の名前付き `Symbol.for` トークン生成関数および DI トークン正規化・検証ヘルパー         |
| `InjectTrpcClient`                                          | `TRPC_CLIENT_TOKEN`（または指定トークン）で `TRPCClient<TRouter>` を注入するパラメータ／プロパティデコレータ |
| `createNestTrpcClient` / `validateNestTrpcClientOptions`    | 既定 `batch: false`（`httpLink`）・`x-request-id` 相関伝播付きの `TRPCClient<TRouter>` 生成・設定検証関数    |
| `extractTrpcClientErrorData`                                | `TRPCClientError` から `@stardustsorcery/lib-trpc` の `StandardTrpcErrorData` を安全に抽出するヘルパー関数   |
| `NestTrpcClientOptions` / `NestTrpcClientUrlOptions`        | `createNestTrpcClient` の設定型（URL モード）および HTTP トランスポート補助型 `NestTrpcHttpTransportOptions` |
| `NestTrpcClientCustomLinksOptions`                          | `createNestTrpcClient` の設定型（カスタム終端 `links` モード）                                               |
| `TrpcBatchOptions` / `TrpcClientHeaderContext`              | オプトインバッチ上限設定型、ヘッダ解決コンテキスト型、および動的ヘッダ関数型 `TrpcClientHeadersResolver`     |
| `TrpcClientModuleOptions` / `TrpcClientModuleExtras`        | `TrpcClientModule.register` 用の同期モジュール設定型                                                         |
| `TrpcClientModuleAsyncOptions` / `TrpcClientOptionsFactory` | `TrpcClientModule.registerAsync`（`useFactory` / `useClass` / `useExisting`）用の非同期設定・ファクトリ型    |
