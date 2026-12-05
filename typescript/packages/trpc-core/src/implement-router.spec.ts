import {initTRPC, TRPCError} from '@trpc/server';
import {z} from 'zod';
import {
  implementRouter,
  notImplemented,
  type InferRouterHandlers,
} from './index.js';

interface TestContext {
  requestId: string;
  role?: string;
}

const t = initTRPC.context<TestContext>().create({allowOutsideOfServer: true});

const withAuditRole = t.middleware(({ctx, next}) => {
  return next({
    ctx: {
      ...ctx,
      role: ctx.role ?? 'auditor',
    },
  });
});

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
type IAppHandlers = InferRouterHandlers<AppRouter, TestContext>;
type IItemsHandlers = InferRouterHandlers<typeof itemsStubRouter, TestContext>;

describe('@stardustsorcery/trpc-core', () => {
  it('throws NOT_IMPLEMENTED when calling stub router procedures directly', async () => {
    const caller = appStubRouter.createCaller({requestId: 'stub-1'});
    await expect(caller.ping()).rejects.toThrow(TRPCError);
    await expect(caller.ping()).rejects.toMatchObject({
      code: 'NOT_IMPLEMENTED',
    });
  });

  it('implements top-level and nested sub-router procedures from a single class preserving `this`', async () => {
    class SingleAppHandler implements IAppHandlers {
      private readonly store = new Map<string, string>();
      private seq = 0;

      ping({ctx}: {ctx: TestContext}) {
        return {pong: true, requestId: ctx.requestId};
      }

      readonly items: IItemsHandlers = {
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
          const id = `item-${this.seq}`;
          this.store.set(id, input.title);
          return {id, title: input.title, role: ctx.role ?? 'none'};
        },
      };
    }

    const implemented = implementRouter<AppRouter, TestContext>(
      appStubRouter,
      new SingleAppHandler(),
    );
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

  it('supports composite sub-router class instances preserving each class `this`', async () => {
    class ItemsSubHandler implements IItemsHandlers {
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

    const implemented = implementRouter<AppRouter, TestContext>(appStubRouter, {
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

  it('preserves input and output validation middlewares on implemented procedures', async () => {
    const implemented = implementRouter<AppRouter, TestContext>(appStubRouter, {
      ping: () => ({pong: true, requestId: 'ok'}),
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

    await expect(caller.items.create({title: 'x'})).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });

    await expect(caller.items.create({title: 'valid'})).rejects.toMatchObject({
      code: 'INTERNAL_SERVER_ERROR',
    });
  });

  it('throws descriptive error when a handler is missing', () => {
    expect(() =>
      implementRouter<AppRouter, TestContext>(appStubRouter, {
        ping: () => ({pong: true, requestId: 'ok'}),
      } as unknown as IAppHandlers),
    ).toThrow('Missing tRPC handler object for router path "items".');
  });
});
