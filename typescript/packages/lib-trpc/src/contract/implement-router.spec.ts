import {
  ResourceNotFoundError,
  UnauthorizedError,
} from '@stardustsorcery/lib-common';
import {initTRPC, lazy} from '@trpc/server';
import {describe, expect, it} from 'vitest';
import {z} from 'zod';
import {createMappedTrpcError} from '../errors/error-mapping.js';
import {implementRouter} from './implement-router.js';
import {bindHandlerMethod, type InferRouterHandlers} from './infer-handlers.js';
import {stubMutation, stubQuery} from './stub-procedures.js';

interface TestContext {
  readonly requestId: string;
  readonly role?: string;
}

const t = initTRPC.context<TestContext>().create({allowOutsideOfServer: true});

const withAuditRole = t.middleware(({ctx, next}) =>
  next({ctx: {...ctx, role: ctx.role ?? 'auditor'}}),
);

const itemsStubRouter = t.router({
  getById: stubQuery(
    t.procedure
      .input(z.object({id: z.string().min(1)}))
      .output(
        z.object({id: z.string(), title: z.string(), requestId: z.string()}),
      ),
  ),
  create: stubMutation(
    t.procedure
      .use(withAuditRole)
      .input(z.object({title: z.string().min(2)}))
      .output(z.object({id: z.string(), title: z.string(), role: z.string()})),
  ),
});

const appStubRouter = t.router({
  ping: stubQuery(
    t.procedure.output(z.object({pong: z.boolean(), requestId: z.string()})),
  ),
  items: itemsStubRouter,
});

type AppRouter = typeof appStubRouter;
type AppHandlers = InferRouterHandlers<AppRouter>;
type ItemsHandlers = InferRouterHandlers<typeof itemsStubRouter>;

describe('implementRouter', () => {
  it('supports single-class and split-class handlers while preserving `this` and input/output validation', async () => {
    class SingleAppHandler implements AppHandlers {
      private readonly store = new Map<string, string>();
      private seq = 0;

      ping({ctx}: {ctx: TestContext}) {
        return {
          pong: true,
          requestId: ctx.requestId,
          internalSecret: 'stripped',
        } as {pong: boolean; requestId: string};
      }

      readonly items: ItemsHandlers = {
        getById: ({input, ctx}) => {
          const title = this.store.get(input.id);
          if (!title) {
            throw new ResourceNotFoundError('Item', input.id);
          }
          return {id: input.id, title, requestId: ctx.requestId};
        },
        create: ({input, ctx}) => {
          this.seq += 1;
          const id = `item-${String(this.seq)}`;
          this.store.set(id, input.title);
          return {id, title: input.title, role: ctx.role};
        },
      };
    }

    const caller = implementRouter(
      appStubRouter,
      new SingleAppHandler(),
    ).createCaller({requestId: 'req-100'});

    await expect(caller.ping()).resolves.toEqual({
      pong: true,
      requestId: 'req-100',
    });
    await expect(caller.items.create({title: 'Crystal'})).resolves.toEqual({
      id: 'item-1',
      title: 'Crystal',
      role: 'auditor',
    });
    await expect(caller.items.getById({id: 'item-1'})).resolves.toEqual({
      id: 'item-1',
      title: 'Crystal',
      requestId: 'req-100',
    });
    await expect(caller.items.getById({id: 'missing'})).rejects.toMatchObject({
      code: 'NOT_FOUND',
      message: "Item 'missing' was not found",
    });
    await expect(caller.items.create({title: 'x'})).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });

    class PingSplit {
      private readonly active = true;
      ping({ctx}: {ctx: TestContext}) {
        return {pong: this.active, requestId: ctx.requestId};
      }
    }
    const splitCaller = implementRouter(appStubRouter, {
      ping: bindHandlerMethod(new PingSplit(), 'ping'),
      items: {
        getById: ({input, ctx}) => ({
          id: input.id,
          title: 'sub',
          requestId: ctx.requestId,
        }),
        create: ({input}) => ({
          id: '1',
          title: input.title,
          role: 123 as unknown as string,
        }),
      },
    }).createCaller({requestId: 'req-200'});

    await expect(splitCaller.ping()).resolves.toEqual({
      pong: true,
      requestId: 'req-200',
    });
    await expect(
      splitCaller.items.create({title: 'valid'}),
    ).rejects.toMatchObject({code: 'INTERNAL_SERVER_ERROR'});
  });

  it('translates BaseError and custom mapError exceptions thrown inside middlewares and resolvers', async () => {
    class CustomConflictException extends Error {}

    const guardMiddleware = t.middleware(({ctx, next}) => {
      if (ctx.role !== 'admin') {
        throw new UnauthorizedError('Admin role required');
      }
      return next();
    });

    const contract = t.router({
      guardedAction: stubMutation(
        t.procedure.use(guardMiddleware).output(z.object({done: z.boolean()})),
      ),
      customConflict: stubMutation(t.procedure.output(z.string())),
    });

    const implemented = implementRouter(
      contract,
      {
        guardedAction: () => ({done: true}),
        customConflict: () => {
          throw new CustomConflictException('Custom framework conflict');
        },
      },
      {
        mapError: err =>
          err instanceof CustomConflictException
            ? createMappedTrpcError({
                code: 'CONFLICT',
                message: err.message,
                cause: err,
              })
            : undefined,
      },
    );

    await expect(
      implemented.createCaller({requestId: 'r-1'}).guardedAction(),
    ).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      message: 'Admin role required',
    });

    const adminCaller = implemented.createCaller({
      requestId: 'r-2',
      role: 'admin',
    });
    await expect(adminCaller.guardedAction()).resolves.toEqual({done: true});
    await expect(adminCaller.customConflict()).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'Custom framework conflict',
    });
  });

  it('preserves stub RootConfig settings (pathSeparator, defaultMeta) and keeps isDev = false by default', () => {
    const customT = initTRPC.meta<{readonly scope?: string}>().create({
      allowOutsideOfServer: true,
      pathSeparator: '~',
      defaultMeta: {scope: 'global-default'},
    });
    const customStub = customT.router({
      check: stubQuery(customT.procedure.output(z.string())),
    });

    const implemented = implementRouter(customStub, {check: () => 'ok'});
    expect(implemented._def._config.pathSeparator).toBe('~');
    expect(implemented._def._config.isDev).toBe(false);
    expect(implemented._def.record.check._def.meta).toEqual({
      scope: 'global-default',
    });
  });

  it('rejects invalid routers, lazy() sub-routers, experimental_caller, missing handlers, and Object.prototype spoofing', () => {
    expect(() =>
      implementRouter(null as unknown as AppRouter, {} as AppHandlers),
    ).toThrow(TypeError);

    const lazyStub = t.router({
      slow: lazy(() => Promise.resolve(itemsStubRouter)),
    });
    expect(() =>
      implementRouter(lazyStub, {
        slow: {
          getById: () => ({id: '1', title: 't', requestId: 'r'}),
          create: () => ({id: '1', title: 't', role: 'r'}),
        },
      }),
    ).toThrow('implementRouter does not support lazy() sub-routers');

    const expCallerProc = stubQuery(
      t.procedure.experimental_caller(async ({invoke}) =>
        invoke({
          ctx: {requestId: 'r'},
          getRawInput: () => Promise.resolve(undefined),
          path: 'exp',
          type: 'query',
          signal: undefined,
          batchIndex: 0,
        }),
      ) as unknown as Parameters<typeof stubQuery>[0],
    );
    expect(() =>
      implementRouter(t.router({exp: expCallerProc}), {exp: () => 'ok'}),
    ).toThrow('implementRouter does not support experimental_caller');

    const protoRouter = t.router({
      toString: stubQuery(t.procedure.output(z.string())),
    });
    expect(() => implementRouter(protoRouter, {})).toThrow(
      'Missing tRPC handler function for procedure "toString".',
    );

    class HandlerWithoutCtorProcedure {
      readonly active = true;
    }
    const ctorRouter = t.router({
      constructor: stubQuery(t.procedure.output(z.string())),
    });
    expect(() =>
      implementRouter(
        ctorRouter,
        new HandlerWithoutCtorProcedure() as unknown as InferRouterHandlers<
          typeof ctorRouter
        >,
      ),
    ).toThrow('Missing tRPC handler function for procedure "constructor".');

    expect(() =>
      implementRouter(appStubRouter, {
        ping: () => ({pong: true, requestId: 'ok'}),
      } as unknown as AppHandlers),
    ).toThrow('Missing tRPC handler object for router path "items".');

    expect(() =>
      implementRouter(appStubRouter, {
        ping: 'not-a-fn',
        items: {},
      } as unknown as AppHandlers),
    ).toThrow('Missing tRPC handler function for procedure "ping".');
  });
});
