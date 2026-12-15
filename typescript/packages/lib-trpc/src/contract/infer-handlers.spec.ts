import {initTRPC} from '@trpc/server';
import {z} from 'zod';
import type {
  InferProcedureHandler,
  InferRouterHandlers,
} from './infer-handlers.js';
import {notImplemented} from './not-implemented.js';

interface RequestContext {
  readonly actorId: string;
}

const t = initTRPC
  .context<RequestContext>()
  .create({allowOutsideOfServer: true});

const nestedStub = t.router({
  findById: t.procedure
    .input(z.object({id: z.string()}))
    .output(z.object({id: z.string(), actorId: z.string()}))
    .query(notImplemented),
});

const _rootStub = t.router({
  health: t.procedure.output(z.object({ok: z.boolean()})).query(notImplemented),
  nested: nestedStub,
});

describe('InferRouterHandlers & InferProcedureHandler', () => {
  it('infers input, output, and default router context types across nested routers', async () => {
    type RootHandlers = InferRouterHandlers<typeof _rootStub>;
    type FindByIdHandler = InferProcedureHandler<
      (typeof nestedStub)['_def']['record']['findById'],
      RequestContext
    >;

    const findById: FindByIdHandler = ({input, ctx}) => ({
      id: input.id,
      actorId: ctx.actorId,
    });

    const handlers: RootHandlers = {
      health: () => Promise.resolve({ok: true}),
      nested: {
        findById,
      },
    };

    await expect(
      handlers.health({input: undefined, ctx: {actorId: 'u-1'}}),
    ).resolves.toEqual({ok: true});
    expect(
      handlers.nested.findById({input: {id: '42'}, ctx: {actorId: 'u-1'}}),
    ).toEqual({id: '42', actorId: 'u-1'});
  });
});
