# `@stardustsorcery/nestjs-lib-appcore-trpc`

`@stardustsorcery/lib-trpc` で定義したスタブ契約ルーターに対し、NestJS DI コンテナ管理のハンドラ・コンテキストファクトリ・リクエスト相関コンテキスト・例外変換境界を統合して Express HTTP アダプタ上へマウントする tRPC サーバー動的モジュールパッケージです。

- **例外自動変換（`try/catch` ボイラープレート排除）**: ハンドラ・プロシージャ middleware・`createContext` / `TrpcContextFactory` 内で送出された `@stardustsorcery/lib-common` の全 `BaseError` サブクラスおよび NestJS `HttpException` を決定論的に `TRPCError` へ自動変換します。
- **5xx 秘匿化とサーバーテレメトリ両立**: 5xx および内部例外（未捕捉 `Error`、サービス内 `ZodError`、`.output(...)` 契約違反等）ではクライアント応答の `message` と `data.stack` を安全にマスクする一方、サーバー側の `onError` フックおよび `Logger` には元の例外メッセージと `cause` を保持したまま通知・記録します。
- **相関コンテキスト統合（`RequestContextService` & `X-Request-Id`）**: `@stardustsorcery/nestjs-lib-appcore` の `AsyncLocalStorage` コンテキスト（未導入時は自動フォールバック）と連携し、`X-Request-Id` 応答ヘッダ返却・tRPC エラー `data.requestId` 付与・5xx エラーログへの `[requestId=...]` 記録を一貫して行います。
- **Express 境界分離 & DoS 保護**: `/trpc` 専用 4 引数 Express エラーミドルウェアにより、`express.json()` の不正 JSON（`400` -> `PARSE_ERROR`）やサイズ超過（`413` -> `PAYLOAD_TOO_LARGE`）が REST 用グローバル `APP_FILTER`（`application/problem+json`）へ漏洩するのを防止します。また `maxBatchSize`（既定 `100`）によるバッチ増幅 DoS 防止や `429` / `503` の `Retry-After` ヘッダ自動伝播を備えています。

## 責務境界（やること・やらないこと）

| やること（`nestjs-lib-appcore-trpc` の責務）                                                        | やらないこと（他パッケージ・アプリ層の責務）                                                                   |
| --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| NestJS Express HTTP アダプタへの tRPC マウント（`globalPrefix` / Swagger 非干渉、CLI 自動スキップ） | フレームワーク非依存の契約定義・`BaseError` マッピング表・エラー整形基盤（`lib-trpc`、再エクスポート無）       |
| `TrpcModule.forRoot` / `forRootAsync`（`useFactory` / `useClass` / `useExisting`）による DI 統合    | トランスポート非依存のセマンティックエラー階層・相関 ID 検証プリミティブ（`lib-common`）                       |
| NestJS `HttpException` および Express `body-parser` エラーから `TRPCError` への変換                 | プロトコル横断の `AsyncLocalStorage` 基盤・Kubernetes ヘルスプローブ（`nestjs-lib-appcore`）                   |
| `RequestContextService` と連携した `requestId` 付与・5xx サーバーログ記録・`Retry-After` 応答付与   | tRPC クライアント機能（`nestjs-lib-trpc` の責務）、REST RFC 9457 `application/problem+json` 変換・OpenAPI 生成 |

## インストール

```bash
pnpm add @stardustsorcery/nestjs-lib-appcore-trpc @stardustsorcery/nestjs-lib-appcore @stardustsorcery/lib-trpc @stardustsorcery/lib-common @trpc/server
```

Peer dependencies: `@stardustsorcery/lib-common`（`^1.0.0`）, `@stardustsorcery/lib-trpc`（`^1.0.0`）, `@stardustsorcery/nestjs-lib-appcore`（`^1.0.0`）, `@nestjs/common`（`^11.0.0 || ^12.0.0`）, `@nestjs/core`（`^11.0.0 || ^12.0.0`）, `@trpc/server`（`^11.0.0`）, `reflect-metadata`（`^0.2.0`）, `express`（`^4.18.0 || ^5.0.0`, optional）

> ユースケース層等で `ResourceNotFoundError` 等のセマンティック例外を送出する場合は [`@stardustsorcery/lib-common`](../lib-common/README.md) から直接 import してください。NestJS アプリケーションから外部 tRPC サービスを呼び出すクライアント用途には [`@stardustsorcery/nestjs-lib-trpc`](../nestjs-lib-trpc/README.md) を利用します。

## クイックスタート（`TrpcModule.forRoot`）

`handlers` や `contextFactory` に `@Injectable()` クラスを指定した場合、依存プロバイダが `imports`（またはグローバルモジュール）から解決可能であれば `providers` への二重登録は不要です。また UseCase が送出する `ResourceNotFoundError` や `ConflictError` サブクラスは自動的に `NOT_FOUND` / `CONFLICT` の tRPC エラーへ変換されます。

```ts
import {Injectable, Module} from '@nestjs/common';
import {ResourceNotFoundError} from '@stardustsorcery/lib-common';
import {stubQuery, type InferRouterHandlers} from '@stardustsorcery/lib-trpc';
import {
  AppCoreModule,
  RequestContextService,
} from '@stardustsorcery/nestjs-lib-appcore';
import {
  TrpcModule,
  type CreateExpressContextOptions,
  type TrpcContextFactory,
} from '@stardustsorcery/nestjs-lib-appcore-trpc';
import {initTRPC} from '@trpc/server';
import {z} from 'zod';

export interface AppTrpcContext {
  readonly requestId: string;
  readonly actorId: string;
}

const t = initTRPC
  .context<AppTrpcContext>()
  .create({allowOutsideOfServer: true});

export const appContractRouter = t.router({
  items: t.router({
    getById: stubQuery(
      t.procedure
        .input(z.object({id: z.uuid()}))
        .output(
          z.object({id: z.uuid(), title: z.string(), actorId: z.string()}),
        ),
    ),
  }),
});

@Injectable()
export class AppTrpcContextFactory implements TrpcContextFactory<AppTrpcContext> {
  constructor(private readonly requestContext: RequestContextService) {}

  createContext({req}: CreateExpressContextOptions): AppTrpcContext {
    const rawActor = req.headers['x-actor-id'];
    const actorId = (Array.isArray(rawActor) ? rawActor[0] : rawActor)?.trim();
    return {
      requestId: this.requestContext.getRequestId() ?? 'unknown',
      actorId: actorId && actorId !== '' ? actorId : 'anonymous',
    };
  }
}

@Injectable()
export class AppTrpcHandler implements InferRouterHandlers<
  typeof appContractRouter
> {
  readonly items = {
    getById: ({input, ctx}: {input: {id: string}; ctx: AppTrpcContext}) => {
      if (input.id === '00000000-0000-4000-8000-000000000000') {
        // 手動 try/catch 不要: 自動的に 404 NOT_FOUND (appCode: 'RESOURCE_NOT_FOUND') へ変換される
        throw new ResourceNotFoundError('Item', input.id);
      }
      return {id: input.id, title: 'Sample', actorId: ctx.actorId};
    },
  };
}

@Module({
  imports: [
    AppCoreModule.forRoot(),
    TrpcModule.forRoot({
      path: '/trpc',
      router: appContractRouter,
      contextFactory: AppTrpcContextFactory,
      handlers: AppTrpcHandler,
      maxBatchSize: 100,
    }),
  ],
})
export class AppModule {}
```

## サブルーター分割ハンドラと非同期構成（`TrpcModule.forRootAsync`）

サブルーター単位で `@Injectable()` ハンドラクラスを分割する場合は、`@stardustsorcery/lib-trpc` の `bindHandlerMethod` と `handlers: { useFactory, inject }` を組み合わせることで、通常のクラスメソッドでも `this` バインディングを安全に維持したまま合成できます。

```ts
import {Injectable, Module} from '@nestjs/common';
import {
  bindHandlerMethod,
  type InferRouterHandlers,
} from '@stardustsorcery/lib-trpc';
import {TrpcModule} from '@stardustsorcery/nestjs-lib-appcore-trpc';
import {appContractRouter} from './app-contract.js';

@Injectable()
class ItemsTrpcHandler implements InferRouterHandlers<
  typeof appContractRouter
>['items'] {
  private readonly defaultTitle = 'Split item';

  getById({input, ctx}: {input: {id: string}; ctx: {actorId: string}}) {
    return {id: input.id, title: this.defaultTitle, actorId: ctx.actorId};
  }
}

@Module({
  imports: [
    TrpcModule.forRootAsync({
      useFactory: () => ({
        path: '/trpc',
        router: appContractRouter,
        handlers: {
          useFactory: (itemsHandler: ItemsTrpcHandler) => ({
            items: {
              getById: bindHandlerMethod(itemsHandler, 'getById'),
            },
          }),
          inject: [ItemsTrpcHandler],
        },
      }),
      extraProviders: [ItemsTrpcHandler],
    }),
  ],
})
export class SplitTrpcModule {}
```

## エクスポート一覧

| シンボル                                                                                   | 用途                                                                                                                                     |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `TrpcModule`                                                                               | `forRoot` / `forRootAsync`（`useFactory` / `useClass` / `useExisting`）を提供する動的モジュール                                          |
| `TRPC_MODULE_OPTIONS`                                                                      | モジュール設定オブジェクトの DI トークン                                                                                                 |
| `DEFAULT_TRPC_PATH` / `DEFAULT_TRPC_MAX_BATCH_SIZE`                                        | 既定マウントパス（`'/trpc'`）および既定最大バッチ件数（`100`）                                                                           |
| `TrpcOptions` / `TrpcModuleOptions` / `TrpcModuleAsyncOptions`                             | 同期・非同期モジュール設定オプション型                                                                                                   |
| `TrpcModuleExtraOptions` / `TrpcOptionsFactory`                                            | 追加モジュール定義オプション型および `useClass` / `useExisting` 用ファクトリインターフェース                                             |
| `TrpcContextFactory`                                                                       | DI 管理のリクエストコンテキスト生成インターフェース                                                                                      |
| `TrpcHandlersOption` / `TrpcHandlersFactory`                                               | ハンドラ指定（DI クラス・`useFactory`・直接オブジェクト）の型定義                                                                        |
| `TrpcErrorHandler` / `TrpcResponseMetaFn`                                                  | `onError` テレメトリフック型および `responseMeta` フック型                                                                               |
| `resolveTrpcMountPath`                                                                     | マウントパス（`'/'` やワイルドカード・ルートパラメータ拒否）の正規化・検証ヘルパー                                                       |
| `HTTP_STATUS_TO_TRPC_CODE` / `httpStatusToTrpcCode`                                        | HTTP ステータスコードから `TRPC_ERROR_CODE_KEY` への変換テーブル・関数                                                                   |
| `mapHttpExceptionToTrpcError` / `mapNestExceptionToTrpcError`                              | NestJS `HttpException` および任意例外からメタデータ付き `TRPCError` への変換関数                                                         |
| `createNestTrpcErrorMapper`                                                                | `implementRouter(..., { mapError })` へ渡せるカスタム + `HttpException` 合成マッパー生成関数                                             |
| `mapExpressMiddlewareErrorToTrpcError`                                                     | `/trpc` 配下の Express `body-parser` エラー（`PARSE_ERROR`, `PAYLOAD_TOO_LARGE` 等）変換関数                                             |
| `StandardTrpcErrorData` / `StandardTrpcErrorShape` / `TrpcErrorMapper`（型再エクスポート） | `TrpcOptions['mapError']` 等のシグネチャ互換用（`1.x` SemVer 維持。新規コードでは `@stardustsorcery/lib-trpc` からの直接 import を推奨） |
| `CreateExpressContextOptions`（型再エクスポート）                                          | `@trpc/server/adapters/express` のコンテキスト生成引数型                                                                                 |
