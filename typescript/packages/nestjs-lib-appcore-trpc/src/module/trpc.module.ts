import {
  Inject,
  Module,
  Optional,
  type DynamicModule,
  type OnModuleInit,
  type Provider,
} from '@nestjs/common';
import {HttpAdapterHost, ModuleRef} from '@nestjs/core';
import {normalizeUrlPath} from '@stardustsorcery/lib-common';
import {
  implementRouter,
  type InferRouterHandlers,
} from '@stardustsorcery/lib-trpc';
import type {AnyRouter, inferRouterContext} from '@trpc/server';
import {
  createExpressMiddleware,
  type CreateExpressContextOptions,
} from '@trpc/server/adapters/express';
import type {Application} from 'express';
import {
  TRPC_MODULE_OPTIONS,
  type TrpcContextFactory,
  type TrpcHandlersFactory,
  type TrpcHandlersOption,
  type TrpcModuleAsyncOptions,
  type TrpcModuleOptions,
} from './trpc-module.options.js';

function isHandlersFactory<TRouter extends AnyRouter, TContext>(
  handlers: TrpcHandlersOption<TRouter, TContext>,
): handlers is TrpcHandlersFactory<TRouter, TContext> {
  return (
    typeof handlers === 'object' &&
    'useFactory' in handlers &&
    typeof handlers.useFactory === 'function'
  );
}

/**
 * スタブ契約ルーターと NestJS DI 管理のハンドラ群を結合し、Express ミドルウェアとしてマウントする動的モジュール。
 */
@Module({})
export class TrpcModule implements OnModuleInit {
  constructor(
    @Inject(TRPC_MODULE_OPTIONS)
    private readonly options: TrpcModuleOptions,
    private readonly moduleRef: ModuleRef,
    @Optional()
    private readonly httpAdapterHost?: HttpAdapterHost,
  ) {}

  /**
   * 同期オプションで {@link TrpcModule} を登録する。
   */
  static register<
    TRouter extends AnyRouter,
    TContext = inferRouterContext<TRouter>,
  >(options: TrpcModuleOptions<TRouter, TContext>): DynamicModule {
    const providers: Provider[] = [
      {
        provide: TRPC_MODULE_OPTIONS,
        useValue: options,
      },
      ...(options.providers ?? []),
    ];

    return {
      module: TrpcModule,
      imports: options.imports ?? [],
      providers,
    };
  }

  /**
   * 非同期ファクトリオプションで {@link TrpcModule} を登録する。
   */
  static registerAsync<
    TRouter extends AnyRouter,
    TContext = inferRouterContext<TRouter>,
  >(asyncOptions: TrpcModuleAsyncOptions<TRouter, TContext>): DynamicModule {
    const providers: Provider[] = [
      {
        provide: TRPC_MODULE_OPTIONS,
        useFactory: asyncOptions.useFactory,
        inject: [...(asyncOptions.inject ?? [])],
      },
      ...(asyncOptions.extraProviders ?? []),
    ];

    return {
      module: TrpcModule,
      imports: asyncOptions.imports ?? [],
      providers,
    };
  }

  async onModuleInit(): Promise<void> {
    // CLI / ワーカー等のスタンドアロン ApplicationContext（HTTP サーバーなし）ではマウントをスキップする。
    const httpAdapter = this.httpAdapterHost?.httpAdapter;
    if (!httpAdapter) {
      return;
    }

    const adapterType = httpAdapter.getType();
    if (adapterType !== 'express') {
      throw new Error(
        `TrpcModule requires the Express HTTP adapter, but received "${adapterType}".`,
      );
    }

    const resolvedHandlers = await this.resolveHandlers(this.options.handlers);
    const implementedRouter = implementRouter<AnyRouter, unknown>(
      this.options.router,
      resolvedHandlers,
    );
    const createContext = this.resolveCreateContext();
    const mountPath = normalizeUrlPath(this.options.path, '/trpc');

    const expressApp = httpAdapter.getInstance<Application>();
    expressApp.use(
      mountPath,
      createExpressMiddleware({
        router: implementedRouter,
        createContext,
        ...(this.options.onError !== undefined
          ? {onError: this.options.onError}
          : {}),
      }),
    );
  }

  private async resolveHandlers(
    handlers: TrpcHandlersOption<AnyRouter, unknown>,
  ): Promise<InferRouterHandlers<AnyRouter, unknown>> {
    // `{ strict: false }` を指定することで、呼び出し元モジュール側で提供されたプロバイダも解決できるようにする。
    if (typeof handlers === 'function') {
      return this.moduleRef.get(handlers, {strict: false});
    }

    if (isHandlersFactory(handlers)) {
      const injectedDeps: unknown[] = (handlers.inject ?? []).map(token =>
        this.moduleRef.get<unknown>(token, {strict: false}),
      );
      const factory = handlers.useFactory as (
        ...args: unknown[]
      ) =>
        | InferRouterHandlers<AnyRouter, unknown>
        | Promise<InferRouterHandlers<AnyRouter, unknown>>;
      return factory(...injectedDeps);
    }

    return handlers;
  }

  private resolveCreateContext(): (
    opts: CreateExpressContextOptions,
  ) => unknown {
    if (this.options.createContext) {
      return this.options.createContext;
    }

    if (this.options.contextFactory) {
      const factory = this.moduleRef.get<TrpcContextFactory>(
        this.options.contextFactory,
        {strict: false},
      );
      return (opts: CreateExpressContextOptions) => factory.createContext(opts);
    }

    return () => ({});
  }
}
