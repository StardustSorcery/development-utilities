import {
  TRPCError,
  getTRPCErrorShape,
  initTRPC,
  type TRPCDataTransformer,
  type TRPCUnsetMarker,
  type inferRouterContext,
  type inferRouterError,
  type inferRouterInputs,
  type inferRouterOutputs,
} from '@trpc/server';
import {describe, expect, expectTypeOf, it} from 'vitest';
import {z} from 'zod';
import {
  isStandardTrpcErrorData,
  type StandardTrpcErrorShape,
} from '../errors/error-formatter.js';
import * as libTrpcPublicApi from '../index.js';
import {
  createContractTrpc,
  type ContractRootTypes,
  type ContractRouter,
  type ContractTrpcRoot,
} from './create-contract-trpc.js';
import {implementRouter} from './implement-router.js';
import type {
  InferRouterHandlers,
  InferRouterProcedureHandler,
} from './infer-handlers.js';
import {
  stubMutation,
  stubQuery,
  type ContractMutation,
  type ContractMutationProcedure,
  type ContractQuery,
  type ContractQueryProcedure,
} from './stub-procedures.js';

type VoidType = ReturnType<() => void>;

describe('createContractTrpc', () => {
  it('preconfigures zero-argument contracts with allowOutsideOfServer: true, isDev: false, StandardTrpcErrorShape, and zero-arg .query() / .mutation()', async () => {
    expect(() => initTRPC.create({isServer: false})).toThrow(
      /non-server environment/i,
    );

    const t = createContractTrpc();
    expect(t._config.allowOutsideOfServer).toBe(true);
    expect(t._config.isDev).toBe(false);

    const contractRouter = t.router({
      ping: t.procedure.output(z.object({ok: z.literal(true)})).query(),
      createItem: t.procedure
        .input(z.object({name: z.string().trim().min(2)}))
        .output(z.object({id: z.string(), name: z.string()}))
        .mutation(),
    });

    type BuiltContractRouter = typeof contractRouter;
    expectTypeOf<BuiltContractRouter>().toEqualTypeOf<
      ContractRouter<{
        ping: ContractQueryProcedure<VoidType, {ok: true}>;
        createItem: ContractMutationProcedure<
          {name: string},
          {id: string; name: string}
        >;
      }>
    >();
    expectTypeOf<
      BuiltContractRouter['_def']['_config']['$types']
    >().toEqualTypeOf<ContractRootTypes>();
    expectTypeOf<
      inferRouterError<BuiltContractRouter>
    >().toEqualTypeOf<StandardTrpcErrorShape>();
    expectTypeOf<
      BuiltContractRouter['_def']['_config']['$types']['transformer']
    >().toEqualTypeOf<false>();
    expectTypeOf(t).toEqualTypeOf<ContractTrpcRoot>();

    const stubCaller = contractRouter.createCaller({});
    await expect(stubCaller.ping()).rejects.toMatchObject({
      code: 'NOT_IMPLEMENTED',
    });
    await expect(stubCaller.createItem({name: 'Stub'})).rejects.toMatchObject({
      code: 'NOT_IMPLEMENTED',
    });

    const formattedInternal = getTRPCErrorShape({
      config: contractRouter._def._config,
      error: new TRPCError({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'db connection secret leaked',
      }),
      type: 'query',
      path: 'ping',
      input: undefined,
      ctx: {requestId: 'req-contract-1'},
    });

    expect(formattedInternal.message).toBe('Internal server error');
    expect(isStandardTrpcErrorData(formattedInternal.data)).toBe(true);
    expect(formattedInternal.data).toEqual({
      code: 'INTERNAL_SERVER_ERROR',
      httpStatus: 500,
      path: 'ping',
      appCode: 'INTERNAL_ERROR',
      requestId: 'req-contract-1',
      retryable: false,
    });
    expect(formattedInternal.data.stack).toBeUndefined();
  });

  it('supports typed TContext and TMeta generics, z.input vs z.output splitting, middlewares, chained .input() / .concat(), nested sub-routers, and mergeRouters', async () => {
    interface ContractContext {
      readonly requestId: string;
      readonly actorId?: string;
    }

    interface ContractMeta {
      readonly authRequired?: boolean;
    }

    const t = createContractTrpc<ContractContext, ContractMeta>();

    expectTypeOf<
      inferRouterContext<ReturnType<typeof t.router>>
    >().toEqualTypeOf<ContractContext>();

    const requireAuth = t.middleware(({ctx, meta, next}) => {
      if (meta?.authRequired && ctx.actorId === undefined) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'Actor authentication required',
        });
      }
      return next({
        ctx: {
          ...ctx,
          actorId: ctx.actorId ?? 'anonymous',
        },
      });
    });

    const tenantScoped = t.procedure.input(
      z.object({tenantId: z.string().default('default-tenant')}),
    );

    const subRouter = t.router({
      whoami: t.procedure
        .meta({authRequired: false})
        .use(requireAuth)
        .output(z.object({actorId: z.string(), requestId: z.string()}))
        .query(),
    });

    const contractRouter = t.router({
      meta: subRouter,
      items: {
        mutateProtected: t.procedure
          .meta({authRequired: true})
          .use(requireAuth)
          .concat(tenantScoped)
          .input(z.object({count: z.coerce.number().int().default(1)}))
          .output(
            z.object({
              actorId: z.string(),
              tenantId: z.string(),
              count: z.number(),
            }),
          )
          .mutation(),
      },
    });

    type Inputs = inferRouterInputs<typeof contractRouter>;
    type Outputs = inferRouterOutputs<typeof contractRouter>;
    expectTypeOf<Inputs['meta']['whoami']>().toEqualTypeOf<VoidType>();
    expectTypeOf<Inputs['items']['mutateProtected']>().toEqualTypeOf<{
      tenantId?: string | undefined;
      count?: unknown;
    }>();
    expectTypeOf<Outputs['items']['mutateProtected']>().toEqualTypeOf<{
      actorId: string;
      tenantId: string;
      count: number;
    }>();

    type Handlers = InferRouterHandlers<typeof contractRouter>;
    type MutateHandler = InferRouterProcedureHandler<
      typeof contractRouter,
      'items.mutateProtected'
    >;

    const mutateProtected: MutateHandler = ({input, ctx}) => {
      expectTypeOf(input).toEqualTypeOf<{
        tenantId: string;
        count: number;
      }>();
      expectTypeOf(ctx).toEqualTypeOf<{
        requestId: string;
        actorId: string;
      }>();
      return {
        actorId: ctx.actorId,
        tenantId: input.tenantId,
        count: input.count,
      };
    };

    const handlers: Handlers = {
      meta: {
        whoami: ({ctx}) => ({actorId: ctx.actorId, requestId: ctx.requestId}),
      },
      items: {
        mutateProtected,
      },
    };

    const implemented = implementRouter(contractRouter, handlers);

    await expect(
      implemented.createCaller({requestId: 'req-anon'}).meta.whoami(),
    ).resolves.toEqual({
      actorId: 'anonymous',
      requestId: 'req-anon',
    });

    await expect(
      implemented
        .createCaller({requestId: 'req-anon'})
        .items.mutateProtected({}),
    ).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      message: 'Actor authentication required',
    });

    await expect(
      implemented
        .createCaller({requestId: 'req-auth', actorId: 'user-7'})
        .items.mutateProtected({}),
    ).resolves.toEqual({
      actorId: 'user-7',
      tenantId: 'default-tenant',
      count: 1,
    });

    const extraRouter = t.router({
      health: t.procedure.output(z.literal('ok')).query(),
    });
    const mergedRouter = t.mergeRouters(subRouter, extraRouter);
    type MergedOutputs = inferRouterOutputs<typeof mergedRouter>;
    expectTypeOf<MergedOutputs>().toEqualTypeOf<{
      whoami: {actorId: string; requestId: string};
      health: 'ok';
    }>();
    const implementedMerged = implementRouter(mergedRouter, {
      whoami: ({ctx}) => ({actorId: ctx.actorId, requestId: ctx.requestId}),
      health: () => 'ok' as const,
    });
    await expect(
      implementedMerged.createCaller({requestId: 'req-m'}).health(),
    ).resolves.toBe('ok');
  });

  it('resolves omitted .output() to undefined on client wire types (Promise<undefined>, not Promise<never>) while allowing void server handlers', async () => {
    const t = createContractTrpc();

    const contractRouter = t.router({
      fireAndForget: t.procedure
        .input(z.object({id: z.string().min(1)}))
        .mutation(),
      emptyVoidMut: t.procedure.mutation(),
      stubFireAndForget: stubMutation(
        t.procedure.input(z.object({id: z.string().min(1)})),
      ),
      stubEmptyQuery: stubQuery(t.procedure),
    });

    type Outputs = inferRouterOutputs<typeof contractRouter>;
    expectTypeOf<Outputs['fireAndForget']>().toEqualTypeOf<undefined>();
    expectTypeOf<Outputs['emptyVoidMut']>().toEqualTypeOf<undefined>();
    expectTypeOf<Outputs['stubFireAndForget']>().toEqualTypeOf<undefined>();
    expectTypeOf<Outputs['stubEmptyQuery']>().toEqualTypeOf<undefined>();

    const stubCaller = contractRouter.createCaller({});
    expectTypeOf(stubCaller.emptyVoidMut).returns.toEqualTypeOf<
      Promise<undefined>
    >();
    expectTypeOf(stubCaller.fireAndForget).returns.toEqualTypeOf<
      Promise<undefined>
    >();
    await expect(stubCaller.emptyVoidMut()).rejects.toMatchObject({
      code: 'NOT_IMPLEMENTED',
    });

    const deletedIds: string[] = [];
    class DeletionService {
      removeSync(id: string): void {
        deletedIds.push(`sync:${id}`);
      }
      async removeAsync(id: string): Promise<void> {
        await Promise.resolve();
        deletedIds.push(`async:${id}`);
      }
    }
    const service = new DeletionService();

    const implemented = implementRouter(contractRouter, {
      fireAndForget: ({input}) => {
        service.removeSync(input.id);
      },
      emptyVoidMut: () => {
        deletedIds.push('empty');
      },
      stubFireAndForget: async ({input}) => {
        await service.removeAsync(input.id);
      },
      stubEmptyQuery: () => undefined,
    });

    const caller = implemented.createCaller({});
    await expect(caller.fireAndForget({id: '1'})).resolves.toBeUndefined();
    await expect(caller.emptyVoidMut()).resolves.toBeUndefined();
    await expect(caller.stubFireAndForget({id: '2'})).resolves.toBeUndefined();
    await expect(caller.stubEmptyQuery()).resolves.toBeUndefined();
    expect(deletedIds).toEqual(['sync:1', 'empty', 'async:2']);
  });

  it('keeps stubQuery / stubMutation backward-compatible and supports concise ContractQuery / ContractMutation explicit aliases', async () => {
    const t = createContractTrpc();

    // Backward-compatible explicit 8-type-arg ReturnType<typeof stubQuery<...>> form
    const legacyTypedPing: ReturnType<
      typeof stubQuery<
        object,
        object,
        object,
        TRPCUnsetMarker,
        TRPCUnsetMarker,
        {ok: true},
        {ok: true},
        (typeof t)['_config']['$types']['errorShape']
      >
    > = stubQuery(t.procedure.output(z.object({ok: z.literal(true)})));

    // Concise Approach B explicit annotations (ContractQuery / ContractMutation)
    const explicitGet: ContractQuery<
      {limit?: number | undefined},
      {items: string[]},
      {limit: number}
    > = t.procedure
      .input(z.object({limit: z.number().int().default(10)}))
      .output(z.object({items: z.array(z.string())}))
      .query();

    const explicitDelete: ContractMutation<{id: string}> = t.procedure
      .input(z.object({id: z.string()}))
      .mutation();

    const explicitRouter: ContractRouter<{
      ping: typeof legacyTypedPing;
      list: typeof explicitGet;
      remove: typeof explicitDelete;
    }> = t.router({
      ping: legacyTypedPing,
      list: explicitGet,
      remove: explicitDelete,
    });

    const removed: string[] = [];
    const implemented = implementRouter(explicitRouter, {
      ping: () => ({ok: true as const}),
      list: ({input}) => {
        expectTypeOf(input).toEqualTypeOf<{limit: number}>();
        return {items: [`limit=${String(input.limit)}`]};
      },
      remove: ({input}) => {
        removed.push(input.id);
      },
    });

    const caller = implemented.createCaller({});
    await expect(caller.ping()).resolves.toEqual({ok: true});
    await expect(caller.list({})).resolves.toEqual({items: ['limit=10']});
    await expect(caller.remove({id: 'a1'})).resolves.toBeUndefined();
    expect(removed).toEqual(['a1']);
  });

  it('forwards contract-level options (defaultMeta, pathSeparator, transformer) and preserves them through implementRouter', async () => {
    interface AuditMeta {
      readonly scope: 'public' | 'internal';
    }

    const jsonEnvelopeTransformer: TRPCDataTransformer = {
      serialize: (value: unknown) => ({wrapped: value}),
      deserialize: (value: unknown) =>
        (value as {readonly wrapped: unknown}).wrapped,
    };

    const t = createContractTrpc<{readonly requestId: string}, AuditMeta>({
      defaultMeta: {scope: 'public'},
      pathSeparator: '~',
      transformer: jsonEnvelopeTransformer,
    });

    expectTypeOf<
      (typeof t)['_config']['$types']['transformer']
    >().toEqualTypeOf<true>();

    const contractRouter = t.router({
      echo: t.procedure
        .input(z.object({label: z.string()}))
        .output(z.string())
        .query(),
    });

    const implemented = implementRouter(contractRouter, {
      echo: ({input, ctx}) => `${ctx.requestId}:${input.label}`,
    });

    expect(implemented._def._config.pathSeparator).toBe('~');
    expect(implemented._def._config.isDev).toBe(false);
    expect(implemented._def.record.echo._def.meta).toEqual({scope: 'public'});
    expect(
      implemented._def._config.transformer.output.serialize('hello'),
    ).toEqual({wrapped: 'hello'});
    await expect(
      implemented.createCaller({requestId: 'req-tx'}).echo({label: 'ping'}),
    ).resolves.toBe('req-tx:ping');
  });

  it('explicitly exports createContractTrpc and stub helpers from the package root without leaking upstream symbols', () => {
    expect(libTrpcPublicApi.createContractTrpc).toBe(createContractTrpc);
    expect(libTrpcPublicApi.stubQuery).toBe(stubQuery);
    expect(libTrpcPublicApi.stubMutation).toBe(stubMutation);
    expect('wrapContractProcedureBuilder' in libTrpcPublicApi).toBe(false);
    expect('initTRPC' in libTrpcPublicApi).toBe(false);
    expect('TRPCError' in libTrpcPublicApi).toBe(false);
    expect('BaseError' in libTrpcPublicApi).toBe(false);
  });
});
