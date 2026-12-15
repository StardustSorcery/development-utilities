import {isBaseError} from '@stardustsorcery/lib-common';
import {
  initTRPC,
  type AnyProcedure,
  type AnyRouter,
  type TRPCRouterRecord,
  type TRPCRuntimeConfigOptions,
} from '@trpc/server';
import {createTrpcErrorFormatter} from '../errors/error-formatter.js';
import {
  getTrpcErrorMetadata,
  toTrpcError,
  type TrpcErrorMapper,
} from '../errors/error-mapping.js';
import type {
  DefaultContextSentinel,
  InferRouterHandlers,
} from './infer-handlers.js';

interface InternalProcedureDef {
  readonly procedure: true;
  readonly type: string;
  readonly inputs: unknown[];
  readonly output?: unknown;
  readonly meta?: unknown;
  readonly middlewares: unknown[];
  readonly experimental_caller?: boolean;
}

/**
 * Optional server-side configuration applied when binding handlers to a stub contract router.
 */
export interface ImplementRouterOptions<TContext = unknown> {
  /** Custom exception mapper consulted before fallback `INTERNAL_SERVER_ERROR` translation. */
  readonly mapError?: TrpcErrorMapper;
  /** Whether to include stack traces in formatted wire responses (`false` by default). */
  readonly includeStack?: boolean;
  /** Correlation ID resolver forwarded to `createTrpcErrorFormatter`. */
  readonly resolveRequestId?: (ctx: TContext | undefined) => string | undefined;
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
  return (
    typeof value === 'function' &&
    '_def' in value &&
    isObjectRecord(value._def) &&
    value._def.procedure === true
  );
}

function assertNoLazyRouters(router: AnyRouter, prefix: string[]): void {
  const routerDef = router._def as unknown as Record<string, unknown>;
  if (isObjectRecord(routerDef.lazy)) {
    const lazyKeys = Object.keys(routerDef.lazy);
    if (lazyKeys.length > 0) {
      const fullPath = [...prefix, lazyKeys[0] ?? '<lazy>'].join('.');
      throw new Error(
        `implementRouter does not support lazy() sub-routers (found at "${fullPath}").`,
      );
    }
  }
}

function getHandlerProperty(
  target: Record<string, unknown>,
  key: string,
): unknown {
  if (
    key === 'constructor' &&
    !Object.prototype.hasOwnProperty.call(target, 'constructor')
  ) {
    return undefined;
  }

  let current: object | null = target;
  while (
    current !== null &&
    current !== Object.prototype &&
    current !== Function.prototype
  ) {
    if (Object.prototype.hasOwnProperty.call(current, key)) {
      return target[key];
    }
    current = Object.getPrototypeOf(current) as object | null;
  }

  return undefined;
}

/**
 * Produces an executable server tRPC router from a stub contract router while preserving:
 * - full `RootConfig` settings (`transformer`, `pathSeparator`, `defaultMeta`, `sse`, `jsonl`, `experimental`),
 * - procedure `input` / `output` validators, `meta`, and custom `.use(...)` middlewares,
 * - automatic `BaseError` (and optional `options.mapError`) translation across middlewares and resolvers,
 * - secure-by-default wire error formatting (`includeStack: false`, 5xx message & stack masking).
 */
export function implementRouter<
  TRouter extends AnyRouter,
  TContext = DefaultContextSentinel,
>(
  stubRouter: TRouter,
  handlers: InferRouterHandlers<NoInfer<TRouter>, TContext>,
  options?: ImplementRouterOptions<
    [TContext] extends [DefaultContextSentinel] ? unknown : TContext
  >,
): TRouter {
  if (!isRouterInstance(stubRouter)) {
    throw new TypeError(
      'implementRouter expected a valid tRPC router instance as the first argument.',
    );
  }

  assertNoLazyRouters(stubRouter, []);

  const stubConfig = stubRouter._def._config as unknown as Record<
    string,
    unknown
  >;
  const includeStack = options?.includeStack === true;
  const customMapper = options?.mapError;

  const {$types: _ignoredTypes, ...passthroughStubConfig} = stubConfig;

  const runtimeConfig = {
    ...passthroughStubConfig,
    transformer: stubRouter._def._config.transformer,
    errorFormatter: createTrpcErrorFormatter({
      includeStack,
      ...(options?.resolveRequestId !== undefined
        ? {resolveRequestId: options.resolveRequestId}
        : {}),
    }),
    isDev: includeStack,
    allowOutsideOfServer: true,
    isServer: true,
  } as unknown as TRPCRuntimeConfigOptions<object, object>;

  const t = initTRPC.create(runtimeConfig);

  const errorBoundaryMiddleware = t.middleware(async ({next}) => {
    const result = await next();
    if (
      !result.ok &&
      result.error.code === 'INTERNAL_SERVER_ERROR' &&
      result.error.cause !== undefined &&
      getTrpcErrorMetadata(result.error) === undefined
    ) {
      const cause = result.error.cause;
      const mappedByCustom = customMapper?.(cause);
      if (mappedByCustom !== undefined) {
        return {...result, error: mappedByCustom};
      }
      if (isBaseError(cause)) {
        return {...result, error: toTrpcError(cause, customMapper)};
      }
    }
    return result;
  });

  const baseProcedure = t.procedure.use(errorBoundaryMiddleware);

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
        const stubDef = item._def as unknown as InternalProcedureDef;
        if (stubDef.experimental_caller === true) {
          throw new Error(
            `implementRouter does not support experimental_caller procedures (found at "${pathLabel}").`,
          );
        }

        const rawHandler = getHandlerProperty(handlerNode, key);
        if (typeof rawHandler !== 'function') {
          throw new Error(
            `Missing tRPC handler function for procedure "${pathLabel}".`,
          );
        }

        const boundHandler = rawHandler.bind(handlerNode) as (
          opts: unknown,
        ) => unknown;

        const wrappedHandler = async (opts: unknown): Promise<unknown> => {
          try {
            return await boundHandler(opts);
          } catch (error) {
            throw toTrpcError(error, customMapper);
          }
        };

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

        const builder = baseProcedure.concat({
          _def: clonedDef,
        } as unknown as Parameters<typeof baseProcedure.concat>[0]);

        if (stubDef.type === 'query') {
          result[key] = builder.query(wrappedHandler);
        } else if (stubDef.type === 'mutation') {
          result[key] = builder.mutation(wrappedHandler);
        } else {
          throw new Error(
            `Unsupported tRPC procedure type "${stubDef.type}" at "${pathLabel}".`,
          );
        }
        continue;
      }

      if (isRouterInstance(item)) {
        assertNoLazyRouters(item, currentPath);
        const subRecord = item._def.record as Record<string, unknown>;
        result[key] = walkRecord(
          subRecord,
          getHandlerProperty(handlerNode, key),
          currentPath,
        );
        continue;
      }

      if (isObjectRecord(item)) {
        result[key] = walkRecord(
          item,
          getHandlerProperty(handlerNode, key),
          currentPath,
        );
        continue;
      }

      throw new Error(
        `Unsupported tRPC router entry at "${pathLabel}" (lazy routers and non-procedure values are not supported).`,
      );
    }

    return result;
  };

  const rootRecord = stubRouter._def.record as Record<string, unknown>;
  const implementedRecord = walkRecord(rootRecord, handlers, []);
  return t.router(implementedRecord as TRPCRouterRecord) as unknown as TRouter;
}
