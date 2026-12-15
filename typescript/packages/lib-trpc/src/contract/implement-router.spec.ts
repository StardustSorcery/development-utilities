import {initTRPC, TRPCError} from '@trpc/server';
import {z} from 'zod';
import {implementRouter} from './implement-router.js';
import type {InferRouterHandlers} from './infer-handlers.js';
import {notImplemented} from './not-implemented.js';

interface TestContext {
  readonly requestId: string;
  readonly role?: string;
}

const t = initTRPC.context<TestContext>().create({allowOutsideOfServer: true});

const withAuditRole = t.middleware(({ctx, next}) =>
  next({
    ctx: {
      ...ctx,
      role: ctx.role ?? 'auditor',
    },
  }),
);

const itemsStubRouter = t.router({
  getById: t.procedure
    .input(z.object({id: z.string().min(1)}))
    .output(
      z.object({id: z.string(), title: z.string(), requestId: z.string()}),
    )
    .query(notImplemented),
  create: t.procedure
    .use(withAuditRole)
    .input(z.object({title: z.string().min(2)}))
    .output(z.object({id: z.string(), title: z.string(), role: z.string()}))
    .mutation(notImplemented),
});

const appStubRouter = t.router({
  ping: t.procedure
    .output(z.object({pong: z.boolean(), requestId: z.string()}))
    .query(notImplemented),
  items: itemsStubRouter,
});

type AppRouter = typeof appStubRouter;
type AppHandlers = InferRouterHandlers<AppRouter>;
type ItemsHandlers = InferRouterHandlers<typeof itemsStubRouter>;

describe('implementRouter', () => {
  it('implements top-level and nested sub-router procedures from a single class while preserving `this`', async () => {
    class SingleAppHandler implements AppHandlers {
      private readonly store = new Map<string, string>();
      private seq = 0;

      ping({ctx}: {ctx: TestContext}) {
        return {pong: true, requestId: ctx.requestId};
      }

      readonly items: ItemsHandlers = {
        getById: ({input, ctx}) => {
          const title = this.store.get(input.id);
          if (!title) {
            throw new TRPCError({
              code: 'NOT_FOUND',
              message: 'Item not found',
            });
          }
          return {id: input.id, title, requestId: ctx.requestId};
        },
        create: ({input, ctx}) => {
          this.seq += 1;
          const id = `item-${String(this.seq)}`;
          this.store.set(id, input.title);
          return {id, title: input.title, role: ctx.role ?? 'none'};
        },
      };
    }

    const implemented = implementRouter(appStubRouter, new SingleAppHandler());
    const caller = implemented.createCaller({requestId: 'req-100'});

    await expect(caller.ping()).resolves.toEqual({
      pong: true,
      requestId: 'req-100',
    });

    const created = await caller.items.create({title: 'Crystal'});
    expect(created).toEqual({id: 'item-1', title: 'Crystal', role: 'auditor'});

    const fetched = await caller.items.getById({id: 'item-1'});
    expect(fetched).toEqual({
      id: 'item-1',
      title: 'Crystal',
      requestId: 'req-100',
    });
  });

  it('supports composite sub-router class instances while preserving each class `this`', async () => {
    class ItemsSubHandler implements ItemsHandlers {
      private readonly prefix = 'sub';

      getById({input, ctx}: {input: {id: string}; ctx: TestContext}) {
        return {
          id: input.id,
          title: `${this.prefix}:${input.id}`,
          requestId: ctx.requestId,
        };
      }

      create({input, ctx}: {input: {title: string}; ctx: TestContext}) {
        return {
          id: `${this.prefix}-new`,
          title: input.title,
          role: ctx.role ?? 'none',
        };
      }
    }

    class PingHandler {
      private readonly active = true;

      ping({ctx}: {ctx: TestContext}) {
        return {pong: this.active, requestId: ctx.requestId};
      }
    }

    const pingHandler = new PingHandler();
    const itemsHandler = new ItemsSubHandler();

    const implemented = implementRouter(appStubRouter, {
      ping: pingHandler.ping.bind(pingHandler),
      items: itemsHandler,
    });
    const caller = implemented.createCaller({requestId: 'req-200'});

    await expect(caller.ping()).resolves.toEqual({
      pong: true,
      requestId: 'req-200',
    });
    await expect(caller.items.getById({id: '42'})).resolves.toEqual({
      id: '42',
      title: 'sub:42',
      requestId: 'req-200',
    });
  });

  it('preserves input/output validation and strips unknown output fields on implemented procedures', async () => {
    const implemented = implementRouter(appStubRouter, {
      ping: () =>
        ({
          pong: true,
          requestId: 'ok',
          internalSecret: 'stripped-by-zod-output',
        }) as {pong: boolean; requestId: string},
      items: {
        getById: ({input, ctx}) => ({
          id: input.id,
          title: 'ok',
          requestId: ctx.requestId,
        }),
        create: ({input}) => ({
          id: '1',
          title: input.title,
          role: 123 as unknown as string,
        }),
      },
    });
    const caller = implemented.createCaller({requestId: 'req-val'});

    await expect(caller.ping()).resolves.toEqual({
      pong: true,
      requestId: 'ok',
    });

    await expect(caller.items.create({title: 'x'})).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });

    await expect(caller.items.create({title: 'valid'})).rejects.toMatchObject({
      code: 'INTERNAL_SERVER_ERROR',
    });
  });

  it('throws descriptive errors when a sub-router handler object or procedure function is missing', () => {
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
