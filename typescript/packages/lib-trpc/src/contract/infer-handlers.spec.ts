import {initTRPC} from '@trpc/server';
import {describe, expect, it} from 'vitest';
import {z} from 'zod';
import {implementRouter} from './implement-router.js';
import {
  bindHandlerMethod,
  type InferRouterHandlers,
  type InferRouterProcedureHandler,
} from './infer-handlers.js';
import {stubMutation, stubQuery} from './stub-procedures.js';

interface RequestContext {
  readonly actorId?: string;
}

const t = initTRPC
  .context<RequestContext>()
  .create({allowOutsideOfServer: true});

const requireActor = t.middleware(({ctx, next}) =>
  next({
    ctx: {
      ...ctx,
      actorId: ctx.actorId ?? 'system-actor',
      verified: true as const,
    },
  }),
);

const nestedStub = t.router({
  list: stubQuery(
    t.procedure
      .input(
        z.object({
          limit: z.coerce.number().int().min(1).max(100).default(20),
          offset: z.coerce.number().int().min(0).default(0),
        }),
      )
      .output(z.object({limit: z.number(), offset: z.number()})),
  ),
  create: stubMutation(
    t.procedure
      .use(requireActor)
      .input(
        z.object({
          title: z.string().trim().min(1),
          status: z.enum(['todo', 'done']).default('todo'),
          tagsCsv: z
            .string()
            .default('')
            .transform(raw =>
              raw === '' ? [] : raw.split(',').map(part => part.trim()),
            ),
        }),
      )
      .output(
        z.object({
          title: z.string(),
          status: z.enum(['todo', 'done']),
          tagCount: z.number(),
          actorId: z.string(),
        }),
      ),
  ),
});

const rootStub = t.router({
  health: stubQuery(t.procedure.output(z.object({ok: z.boolean()}))),
  nested: nestedStub,
});

describe('stubQuery/stubMutation, InferRouterHandlers, & bindHandlerMethod', () => {
  it('throws NOT_IMPLEMENTED when unimplemented stub procedures are invoked directly', async () => {
    const stubCaller = rootStub.createCaller({});
    await expect(stubCaller.health()).rejects.toMatchObject({
      code: 'NOT_IMPLEMENTED',
    });
    await expect(stubCaller.nested.list({})).rejects.toMatchObject({
      code: 'NOT_IMPLEMENTED',
    });
    await expect(
      stubCaller.nested.create({title: 'Stub'}),
    ).rejects.toMatchObject({code: 'NOT_IMPLEMENTED'});
  });

  it('infers parsed z.output inputs (default, coerce, transform), middleware-narrowed context, and dot-path handlers', async () => {
    type RootHandlers = InferRouterHandlers<typeof rootStub>;
    type CreateHandler = InferRouterProcedureHandler<
      typeof rootStub,
      'nested.create'
    >;

    class HealthSplitService {
      private readonly healthy = true;
      check() {
        return {ok: this.healthy};
      }
    }

    const createHandler: CreateHandler = ({input, ctx, path, type}) => {
      const tagCount: number = input.tagsCsv.length;
      const verifiedFlag: true = ctx.verified;
      expect(verifiedFlag).toBe(true);
      expect(path).toBe('nested.create');
      expect(type).toBe('mutation');
      return {
        title: input.title,
        status: input.status,
        tagCount,
        actorId: ctx.actorId,
      };
    };

    const handlers: RootHandlers = {
      health: bindHandlerMethod(new HealthSplitService(), 'check'),
      nested: {
        list: ({input}) => {
          const limit: number = input.limit;
          const offset: number = input.offset;
          return {limit, offset};
        },
        create: createHandler,
      },
    };

    const caller = implementRouter(rootStub, handlers).createCaller({
      actorId: 'u-42',
    });

    await expect(caller.health()).resolves.toEqual({ok: true});
    await expect(caller.nested.list({})).resolves.toEqual({
      limit: 20,
      offset: 0,
    });
    await expect(
      caller.nested.create({title: '  Build  ', tagsCsv: 'a, b, c'}),
    ).resolves.toEqual({
      title: 'Build',
      status: 'todo',
      tagCount: 3,
      actorId: 'u-42',
    });
  });

  it('throws TypeError when bindHandlerMethod targets a non-function property at runtime', () => {
    const broken = {notFn: 123} as unknown as {notFn: () => number};
    expect(() => bindHandlerMethod(broken, 'notFn')).toThrow(TypeError);
  });
});
