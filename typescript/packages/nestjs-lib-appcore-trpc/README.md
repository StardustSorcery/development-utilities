# `@stardustsorcery/nestjs-lib-appcore-trpc`

`@stardustsorcery/lib-trpc` で定義したスタブ契約ルーターに対し、NestJS の DI コンテナで管理されるハンドラおよびコンテキスト生成処理を結合して Express ミドルウェアとしてマウントする動的モジュールパッケージです。

## インストール

```bash
pnpm add @stardustsorcery/nestjs-lib-appcore-trpc @stardustsorcery/lib-trpc
```

Peer dependencies: `@nestjs/common`（`^11 || ^12`）, `@nestjs/core`（`^11 || ^12`）, `@trpc/server`（`^11`）, `express`（`^4.18 || ^5`）

## 提供機能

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

interface RequestContext {
  readonly actorId: string;
}

const t = initTRPC.context<RequestContext>().create();

export const appContractRouter = t.router({
  ping: t.procedure
    .output(z.object({ok: z.boolean(), actorId: z.string()}))
    .query(notImplemented),
});

@Injectable()
export class AppTrpcHandler implements InferRouterHandlers<
  typeof appContractRouter
> {
  ping({ctx}: {ctx: RequestContext}) {
    return {ok: true, actorId: ctx.actorId};
  }
}

@Module({
  imports: [
    TrpcModule.register({
      path: '/trpc',
      router: appContractRouter,
      createContext: ({req}) => ({
        actorId: String(req.headers['x-actor-id'] ?? 'anonymous'),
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
import {
  TrpcModule,
  type CreateExpressContextOptions,
  type TrpcContextFactory,
} from '@stardustsorcery/nestjs-lib-appcore-trpc';

@Injectable()
class AppContextFactory implements TrpcContextFactory<RequestContext> {
  createContext({req}: CreateExpressContextOptions): RequestContext {
    return {actorId: String(req.headers['x-actor-id'] ?? 'anonymous')};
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
          useFactory: (pingHandler: AppTrpcHandler) => ({
            ping: opts => pingHandler.ping(opts),
          }),
          inject: [AppTrpcHandler],
        },
      }),
    }),
  ],
  providers: [AppTrpcHandler, AppContextFactory],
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
