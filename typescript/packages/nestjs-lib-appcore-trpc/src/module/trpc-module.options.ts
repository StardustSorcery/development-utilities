import type {
  InjectionToken,
  ModuleMetadata,
  Provider,
  Type,
} from '@nestjs/common';
import type {InferRouterHandlers} from '@stardustsorcery/lib-trpc';
import type {AnyRouter, inferRouterContext} from '@trpc/server';
import type {
  CreateExpressContextOptions,
  createExpressMiddleware,
} from '@trpc/server/adapters/express';

type DefaultTrpcContext<TRouter extends AnyRouter> = AnyRouter extends TRouter
  ? unknown
  : inferRouterContext<TRouter>;

/**
 * {@link TrpcModule} の設定オブジェクトを DI コンテナへ登録するトークン。
 */
export const TRPC_MODULE_OPTIONS = Symbol('TRPC_MODULE_OPTIONS');

/**
 * リクエストごとに tRPC コンテキストを生成する DI 管理用ファクトリインターフェース。
 */
export interface TrpcContextFactory<TContext = unknown> {
  createContext(
    opts: CreateExpressContextOptions,
  ): TContext | Promise<TContext>;
}

/**
 * 複数の DI プロバイダを注入して tRPC ハンドラツリーを組み立てるファクトリ定義。
 */
export interface TrpcHandlersFactory<
  TRouter extends AnyRouter,
  TContext = DefaultTrpcContext<TRouter>,
> {
  /** 注入されたプロバイダからハンドラオブジェクトを構築するファクトリ関数。 */
  readonly useFactory: (
    ...args: never[]
  ) =>
    | InferRouterHandlers<TRouter, TContext>
    | Promise<InferRouterHandlers<TRouter, TContext>>;
  /** `useFactory` の引数へ順番に注入する DI トークン配列。 */
  readonly inject?: readonly InjectionToken[];
}

/**
 * {@link TrpcModuleOptions.handlers} に渡せるハンドラ指定形式（DI クラストークン・ファクトリ・直接オブジェクト）。
 */
export type TrpcHandlersOption<
  TRouter extends AnyRouter,
  TContext = DefaultTrpcContext<TRouter>,
> =
  | Type<InferRouterHandlers<TRouter, TContext>>
  | TrpcHandlersFactory<TRouter, TContext>
  | InferRouterHandlers<TRouter, TContext>;

/**
 * tRPC リクエスト処理中に発生したエラーを受け取るコールバック型。
 */
export type TrpcErrorHandler = NonNullable<
  Parameters<typeof createExpressMiddleware>[0]['onError']
>;

/**
 * {@link TrpcModule.register} の設定オプション。
 */
export interface TrpcModuleOptions<
  TRouter extends AnyRouter = AnyRouter,
  TContext = DefaultTrpcContext<TRouter>,
> {
  /**
   * tRPC ミドルウェアをマウントするベースパス。
   *
   * @default '/trpc'
   */
  readonly path?: string;
  /** `@stardustsorcery/lib-trpc` 等で定義したスタブ契約ルーター。 */
  readonly router: TRouter;
  /** ルーターの各プロシージャに対応するハンドラ実装（DI クラス・ファクトリ・直接オブジェクト）。 */
  readonly handlers: TrpcHandlersOption<TRouter, TContext>;
  /** リクエストごとにコンテキストを生成するインライン関数（`contextFactory` より優先）。 */
  readonly createContext?: (
    opts: CreateExpressContextOptions,
  ) => TContext | Promise<TContext>;
  /** リクエストごとにコンテキストを生成する DI プロバイダクラス。 */
  readonly contextFactory?: Type<TrpcContextFactory<TContext>>;
  /** エラー発生時のフック関数。 */
  readonly onError?: TrpcErrorHandler;
  /** モジュールスコープに追加インポートする NestJS モジュール群。 */
  readonly imports?: ModuleMetadata['imports'];
  /** モジュールスコープに追加登録する NestJS プロバイダ群。 */
  readonly providers?: Provider[];
}

/**
 * {@link TrpcModule.registerAsync} の非同期設定オプション。
 */
export interface TrpcModuleAsyncOptions<
  TRouter extends AnyRouter = AnyRouter,
  TContext = DefaultTrpcContext<TRouter>,
> {
  /** モジュールスコープにインポートする NestJS モジュール群。 */
  readonly imports?: ModuleMetadata['imports'];
  /** `useFactory` の引数へ順番に注入する DI トークン配列。 */
  readonly inject?: readonly InjectionToken[];
  /** {@link TrpcModuleOptions} を生成する非同期／同期ファクトリ関数。 */
  readonly useFactory: (
    ...args: never[]
  ) =>
    | TrpcModuleOptions<TRouter, TContext>
    | Promise<TrpcModuleOptions<TRouter, TContext>>;
  /** モジュールスコープに追加登録する補助プロバイダ群。 */
  readonly extraProviders?: Provider[];
}
