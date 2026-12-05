import {
  Inject,
  Module,
  Optional,
  type DynamicModule,
  type OnModuleInit,
  type Provider,
} from '@nestjs/common';
import {HttpAdapterHost, ModuleRef} from '@nestjs/core';
import type {AnyRouter} from '@trpc/server';
import {
  createExpressMiddleware,
  type CreateExpressContextOptions,
} from '@trpc/server/adapters/express';
import {
  implementRouter,
  type RouterHandlersInput,
} from '@stardustsorcery/trpc-core';
import type {Application} from 'express';
import {
  TRPC_MODULE_OPTIONS,
  type TrpcContextFactory,
  type TrpcHandlersFactory,
  type TrpcHandlersOption,
  type TrpcModuleAsyncOptions,
  type TrpcModuleOptions,
} from './interfaces.js';

function isHandlersFactory<TRouter extends AnyRouter, TContext>(
  handlers: TrpcHandlersOption<TRouter, TContext>,
): handlers is TrpcHandlersFactory<TRouter, TContext> {
  return (
    typeof handlers === 'object' &&
    'useFactory' in handlers &&
    typeof handlers.useFactory === 'function'
  );
}

function normalizeMountPath(path?: string): string {
  if (!path || path.trim() === '') {
    return '/trpc';
  }
  return path.startsWith('/') ? path : `/${path}`;
}

@Module({})
export class TrpcModule implements OnModuleInit {
  constructor(
    @Inject(TRPC_MODULE_OPTIONS)
    private readonly options: TrpcModuleOptions,
    private readonly moduleRef: ModuleRef,
    @Optional()
    private readonly httpAdapterHost?: HttpAdapterHost,
  ) {}

  static register<TRouter extends AnyRouter, TContext = unknown>(
    options: TrpcModuleOptions<TRouter, TContext>,
  ): DynamicModule {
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

  static registerAsync<TRouter extends AnyRouter, TContext = unknown>(
    asyncOptions: TrpcModuleAsyncOptions<TRouter, TContext>,
  ): DynamicModule {
    const providers: Provider[] = [
      {
        provide: TRPC_MODULE_OPTIONS,
        useFactory: asyncOptions.useFactory,
        inject: asyncOptions.inject ?? [],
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
    const httpAdapter = this.httpAdapterHost?.httpAdapter;
    if (!httpAdapter) {
      return;
    }

    const resolvedHandlers = await this.resolveHandlers(this.options.handlers);
    const implementedRouter = implementRouter(
      this.options.router,
      resolvedHandlers,
    );
    const createContext = this.resolveCreateContext();
    const mountPath = normalizeMountPath(this.options.path);

    const expressApp = httpAdapter.getInstance<Application>();
    expressApp.use(
      mountPath,
      createExpressMiddleware({
        router: implementedRouter,
        createContext,
        onError: this.options.onError,
      }),
    );
  }

  private async resolveHandlers(
    handlers: TrpcHandlersOption<AnyRouter>,
  ): Promise<RouterHandlersInput<AnyRouter>> {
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
        | RouterHandlersInput<AnyRouter>
        | Promise<RouterHandlersInput<AnyRouter>>;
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
