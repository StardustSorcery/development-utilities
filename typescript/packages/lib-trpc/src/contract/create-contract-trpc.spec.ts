import {
  TRPCError,
  getTRPCErrorShape,
  initTRPC,
  type TRPCDataTransformer,
  type inferRouterContext,
  type inferRouterError,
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
  type ContractTrpcRoot,
} from './create-contract-trpc.js';
import {implementRouter} from './implement-router.js';
import type {
  InferRouterHandlers,
  InferRouterProcedureHandler,
} from './infer-handlers.js';
import {stubMutation, stubQuery} from './stub-procedures.js';

describe('createContractTrpc', () => {
  it('preconfigures zero-argument contracts with allowOutsideOfServer: true, isDev: false, and StandardTrpcErrorShape', async () => {
    expect(() => initTRPC.create({isServer: false})).toThrow(
      /non-server environment/i,
    );

    const t = createContractTrpc();
    expect(t._config.allowOutsideOfServer).toBe(true);
    expect(t._config.isDev).toBe(false);

    const contractRouter = t.router({
      ping: stubQuery(t.procedure.output(z.object({ok: z.literal(true)}))),
      createItem: stubMutation(
        t.procedure
          .input(z.object({name: z.string().trim().min(2)}))
          .output(z.object({id: z.string(), name: z.string()})),
      ),
    });

    type ContractRouter = typeof contractRouter;
    expectTypeOf<
      inferRouterError<ContractRouter>
    >().toEqualTypeOf<StandardTrpcErrorShape>();
    expectTypeOf<
      ContractRouter['_def']['_config']['$types']['transformer']
    >().toEqualTypeOf<false>();
    expectTypeOf(t).toEqualTypeOf<ContractTrpcRoot>();

    const stubCaller = contractRouter.createCaller({});
    await expect(stubCaller.ping()).rejects.toMatchObject({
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

  it('supports typed TContext and TMeta generics directly without .context<>() or .meta<>() builder chaining', async () => {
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

    const contractRouter = t.router({
      whoami: stubQuery(
        t.procedure
          .meta({authRequired: false})
          .use(requireAuth)
          .output(z.object({actorId: z.string(), requestId: z.string()})),
      ),
      mutateProtected: stubMutation(
        t.procedure
          .meta({authRequired: true})
          .use(requireAuth)
          .input(z.object({count: z.coerce.number().int().default(1)}))
          .output(z.object({actorId: z.string(), count: z.number()})),
      ),
    });

    type Handlers = InferRouterHandlers<typeof contractRouter>;
    type MutateHandler = InferRouterProcedureHandler<
      typeof contractRouter,
      'mutateProtected'
    >;

    const mutateProtected: MutateHandler = ({input, ctx}) => {
      expectTypeOf(input).toEqualTypeOf<{count: number}>();
      expectTypeOf(ctx).toEqualTypeOf<{
        requestId: string;
        actorId: string;
      }>();
      return {actorId: ctx.actorId, count: input.count};
    };

    const handlers: Handlers = {
      whoami: ({ctx}) => ({actorId: ctx.actorId, requestId: ctx.requestId}),
      mutateProtected,
    };

    const implemented = implementRouter(contractRouter, handlers);

    await expect(
      implemented.createCaller({requestId: 'req-anon'}).whoami(),
    ).resolves.toEqual({
      actorId: 'anonymous',
      requestId: 'req-anon',
    });

    await expect(
      implemented.createCaller({requestId: 'req-anon'}).mutateProtected({}),
    ).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      message: 'Actor authentication required',
    });

    await expect(
      implemented
        .createCaller({requestId: 'req-auth', actorId: 'user-7'})
        .mutateProtected({}),
    ).resolves.toEqual({
      actorId: 'user-7',
      count: 1,
    });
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
      echo: stubQuery(
        t.procedure.input(z.object({label: z.string()})).output(z.string()),
      ),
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

  it('explicitly exports createContractTrpc from the package root without leaking upstream symbols', () => {
    expect(libTrpcPublicApi.createContractTrpc).toBe(createContractTrpc);
    expect('initTRPC' in libTrpcPublicApi).toBe(false);
    expect('TRPCError' in libTrpcPublicApi).toBe(false);
    expect('BaseError' in libTrpcPublicApi).toBe(false);
  });
});
