# `@stardustsorcery/nestjs-lib-appcore-trpc`

`@stardustsorcery/lib-trpc` で定義したスタブ契約ルーターに対し、NestJS の DI コンテナで管理されるハンドラおよびコンテキスト生成処理を結合して Express ミドルウェアとしてマウントする動的モジュールパッケージです。

## インストール

```bash
pnpm add @stardustsorcery/nestjs-lib-appcore-trpc @stardustsorcery/lib-trpc @trpc/server
```

Peer dependencies: `@nestjs/common`（`^11 || ^12`）, `@nestjs/core`（`^11 || ^12`）, `@trpc/server`（`^11`）, `express`（`^4.18 || ^5`）

## 提供機能

- **マウントパスとアダプタ仕様**: Express HTTP アダプタ（`@nestjs/platform-express`）上に直接ミドルウェアを登録するため、`app.setGlobalPrefix('api')` の影響を受けずに `path`（既定 `'/trpc'`、前後スラッシュは自動正規化）へマウントされます。CLI / ワーカー等のスタンドアロン `ApplicationContext`（HTTP アダプタ不在時）ではマウントを安全にスキップし、Fastify 等の非 Express HTTP アダプタ環境では起動時に明示エラーを送出します。
- **コンテキスト解決の優先順位**: `createContext`（インライン関数）と `contextFactory`（DI クラス）の双方が指定された場合は `createContext` が優先され、両方省略時は空オブジェクト `{}` がコンテキストとして渡されます。

### 1. 単一 `@Injectable()` ハンドラクラスでの登録（`TrpcModule.register`）

```ts
import {Injectable, Module} from '@nestjs/common';
import {
  notImplemented,
  type InferRouterHandlers,
} from '@stardustsorcery/lib-trpc';
import {TrpcModule} from '@stardustsorcery/nestjs-lib-appcore-trpc';
import {initTRPC} from '@trpc/server';
import {z} from 'zod';

export interface RequestContext {
  readonly actorId: string;
}

const t = initTRPC.context<RequestContext>().create();

export const itemsContractRouter = t.router({
  getById: t.procedure
    .input(z.object({id: z.uuid()}))
    .output(z.object({id: z.uuid(), actorId: z.string()}))
    .query(notImplemented),
});

export const appContractRouter = t.router({
  ping: t.procedure
    .output(z.object({ok: z.boolean(), actorId: z.string()}))
    .query(notImplemented),
  items: itemsContractRouter,
});

@Injectable()
export class AppTrpcHandler implements InferRouterHandlers<
  typeof appContractRouter
> {
  ping({ctx}: {ctx: RequestContext}) {
    return {ok: true, actorId: ctx.actorId};
  }

  readonly items: InferRouterHandlers<typeof itemsContractRouter> = {
    getById: ({input, ctx}) => ({id: input.id, actorId: ctx.actorId}),
  };
}

@Module({
  imports: [
    TrpcModule.register({
      path: '/trpc',
      router: appContractRouter,
      createContext: ({req}) => ({
        actorId:
          (Array.isArray(req.headers['x-actor-id'])
            ? req.headers['x-actor-id'][0]
            : req.headers['x-actor-id']) ?? 'anonymous',
      }),
      handlers: AppTrpcHandler,
    }),
  ],
  providers: [AppTrpcHandler],
})
export class AppModule {}
```

### 2. サブルーター分割ハンドラと非同期構成（`TrpcModule.registerAsync` / `TrpcContextFactory`）

サブルーターごとに `@Injectable()` クラスを分割し、`handlers: { useFactory, inject }` で合成することも可能です。また `contextFactory` に `TrpcContextFactory` 実装クラスを指定すると、他の DI プロバイダを注入してリクエストコンテキストを構築できます。

```ts
import {Injectable, Module} from '@nestjs/common';
import type {InferRouterHandlers} from '@stardustsorcery/lib-trpc';
import {
  TrpcModule,
  type CreateExpressContextOptions,
  type TrpcContextFactory,
} from '@stardustsorcery/nestjs-lib-appcore-trpc';
import {
  appContractRouter,
  itemsContractRouter,
  type RequestContext,
} from './app-contract.js';

@Injectable()
class PingTrpcHandler {
  ping({ctx}: {ctx: RequestContext}) {
    return {ok: true, actorId: ctx.actorId};
  }
}

@Injectable()
class ItemsTrpcHandler implements InferRouterHandlers<
  typeof itemsContractRouter
> {
  getById({input, ctx}: {input: {id: string}; ctx: RequestContext}) {
    return {id: input.id, actorId: ctx.actorId};
  }
}

@Injectable()
class AppContextFactory implements TrpcContextFactory<RequestContext> {
  createContext({req}: CreateExpressContextOptions): RequestContext {
    const header = req.headers['x-actor-id'];
    return {
      actorId: (Array.isArray(header) ? header[0] : header) ?? 'anonymous',
    };
  }
}

@Module({
  imports: [
    TrpcModule.registerAsync({
      useFactory: () => ({
        path: '/trpc',
        router: appContractRouter,
        contextFactory: AppContextFactory,
        handlers: {
          useFactory: (
            pingHandler: PingTrpcHandler,
            itemsHandler: ItemsTrpcHandler,
          ): InferRouterHandlers<typeof appContractRouter> => ({
            ping: opts => pingHandler.ping(opts),
            items: itemsHandler,
          }),
          inject: [PingTrpcHandler, ItemsTrpcHandler],
        },
      }),
    }),
  ],
  providers: [PingTrpcHandler, ItemsTrpcHandler, AppContextFactory],
})
export class AsyncAppModule {}
```

### エクスポート一覧

| シンボル                                       | 用途                                                                                                 |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `TrpcModule`                                   | `register` / `registerAsync` で tRPC ルーターを Express ミドルウェアとしてマウントする動的モジュール |
| `TRPC_MODULE_OPTIONS`                          | モジュールオプション注入用の Symbol トークン                                                         |
| `TrpcModuleOptions` / `TrpcModuleAsyncOptions` | `TrpcModule.register` / `registerAsync` のオプション型                                               |
| `TrpcContextFactory`                           | DI プロバイダとしてリクエストコンテキストを生成するファクトリインターフェース                        |
| `TrpcHandlersOption` / `TrpcHandlersFactory`   | ハンドラ指定（DI クラス・`useFactory`・直接オブジェクト）の型定義                                    |
| `TrpcErrorHandler`                             | tRPC エラー発生時の `onError` コールバック型                                                         |
| `CreateExpressContextOptions`                  | `@trpc/server/adapters/express` のコンテキスト生成引数型の再エクスポート                             |
