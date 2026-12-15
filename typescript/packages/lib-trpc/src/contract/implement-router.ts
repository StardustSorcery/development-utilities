import {
  initTRPC,
  type AnyProcedure,
  type AnyRouter,
  type TRPCRouterRecord,
  type inferRouterContext,
} from '@trpc/server';
import type {InferRouterHandlers} from './infer-handlers.js';

interface InternalProcedureDef {
  readonly procedure: true;
  readonly type: string;
  readonly inputs: unknown[];
  readonly output?: unknown;
  readonly meta?: unknown;
  readonly middlewares: unknown[];
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRouterInstance(value: unknown): value is AnyRouter {
  return (
    isObjectRecord(value) &&
    '_def' in value &&
    isObjectRecord(value._def) &&
    value._def.router === true
  );
}

function isProcedureFn(value: unknown): value is AnyProcedure {
  return typeof value === 'function' && '_def' in value;
}

/**
 * スタブ契約ルーターの各プロシージャ設定（`input` / `output` スキーマ・`meta`・カスタム middleware）を維持したまま、
 * 実ハンドラ関数群をバインドした実行可能な tRPC ルーターを生成する。
 */
export function implementRouter<
  TRouter extends AnyRouter,
  TContext = inferRouterContext<TRouter>,
>(
  stubRouter: TRouter,
  handlers: InferRouterHandlers<TRouter, TContext>,
): TRouter {
  const stubConfig = stubRouter._def._config;
  const t = initTRPC.create({
    transformer: stubConfig.transformer,
    errorFormatter: stubConfig.errorFormatter,
    isDev: stubConfig.isDev,
    allowOutsideOfServer: true,
    isServer: true,
  });

  const walkRecord = (
    recordNode: Record<string, unknown>,
    handlerNode: unknown,
    path: string[],
  ): Record<string, unknown> => {
    if (!isObjectRecord(handlerNode)) {
      const target = path.length > 0 ? path.join('.') : '<root>';
      throw new Error(
        `Missing tRPC handler object for router path "${target}".`,
      );
    }

    const result: Record<string, unknown> = {};

    for (const [key, item] of Object.entries(recordNode)) {
      const currentPath = [...path, key];
      const pathLabel = currentPath.join('.');

      if (isProcedureFn(item)) {
        const rawHandler = handlerNode[key];
        if (typeof rawHandler !== 'function') {
          throw new Error(
            `Missing tRPC handler function for procedure "${pathLabel}".`,
          );
        }

        // ハンドラをクラスインスタンスとして渡した場合でもメソッド内の `this` が失われないよう bind する。
        const boundHandler = rawHandler.bind(handlerNode) as (
          opts: unknown,
        ) => unknown;
        const stubDef = item._def as unknown as InternalProcedureDef;
        // tRPC v11 の createResolver は `.input()` / `.output()` / `.use()` の middleware 群の末尾に
        // resolver 実行用 middleware を 1 つ追加するため、末尾 1 件（notImplemented）のみを除外して差し替える。
        const priorMiddlewares = Array.isArray(stubDef.middlewares)
          ? stubDef.middlewares.slice(0, -1)
          : [];

        const clonedDef: Record<string, unknown> = {
          procedure: true,
          inputs: Array.isArray(stubDef.inputs) ? [...stubDef.inputs] : [],
          middlewares: priorMiddlewares,
          meta: stubDef.meta,
        };
        if ('output' in stubDef && stubDef.output !== undefined) {
          clonedDef.output = stubDef.output;
        }

        const builder = t.procedure.concat({
          _def: clonedDef,
        } as unknown as Parameters<typeof t.procedure.concat>[0]);

        if (stubDef.type === 'query') {
          result[key] = builder.query(boundHandler);
        } else if (stubDef.type === 'mutation') {
          result[key] = builder.mutation(boundHandler);
        } else if (stubDef.type === 'subscription') {
          result[key] = builder.subscription(boundHandler);
        } else {
          throw new Error(
            `Unsupported tRPC procedure type "${stubDef.type}" at "${pathLabel}".`,
          );
        }
        continue;
      }

      if (isRouterInstance(item)) {
        const subRecord = item._def.record as Record<string, unknown>;
        result[key] = walkRecord(subRecord, handlerNode[key], currentPath);
        continue;
      }

      if (isObjectRecord(item)) {
        result[key] = walkRecord(item, handlerNode[key], currentPath);
        continue;
      }
    }

    return result;
  };

  const rootRecord = stubRouter._def.record as Record<string, unknown>;
  const implementedRecord = walkRecord(rootRecord, handlers, []);
  return t.router(implementedRecord as TRPCRouterRecord) as unknown as TRouter;
}
