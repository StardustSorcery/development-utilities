import {
  notImplemented,
  type InferProcedureHandler,
  type InferRouterHandlers,
} from '@stardustsorcery/lib-trpc';
import {initTRPC, TRPCError} from '@trpc/server';
import {
  createTaskTrpcInputSchema,
  deleteTaskResultSchema,
  listTasksInputSchema,
  taskIdParamSchema,
  taskListSchema,
  taskSchema,
  trpcPingOutputSchema,
  trpcWhoamiSchema,
  updateTaskTrpcInputSchema,
} from '../schemas/task.schemas.js';
import type {ExampleTrpcContext} from './trpc.context.js';

export interface ExampleProcedureMeta {
  readonly authRequired?: boolean;
}

const t = initTRPC
  .context<ExampleTrpcContext>()
  .meta<ExampleProcedureMeta>()
  .create({allowOutsideOfServer: true});

const enforceProcedureAuth = t.middleware(({ctx, meta, next}) => {
  if (meta?.authRequired && ctx.actorId === undefined) {
    throw new TRPCError({
      code: 'UNAUTHORIZED',
      message: 'Header x-actor-id is required for this procedure',
    });
  }
  return next({ctx});
});

const publicProcedure = t.procedure
  .meta({authRequired: false})
  .use(enforceProcedureAuth);

const protectedProcedure = t.procedure
  .meta({authRequired: true})
  .use(enforceProcedureAuth);

export const metaContractRouter = t.router({
  whoami: publicProcedure.output(trpcWhoamiSchema).query(notImplemented),
});

export const tasksContractRouter = t.router({
  list: publicProcedure
    .input(listTasksInputSchema)
    .output(taskListSchema)
    .query(notImplemented),
  getById: publicProcedure
    .input(taskIdParamSchema)
    .output(taskSchema)
    .query(notImplemented),
  create: protectedProcedure
    .input(createTaskTrpcInputSchema)
    .output(taskSchema)
    .mutation(notImplemented),
  update: protectedProcedure
    .input(updateTaskTrpcInputSchema)
    .output(taskSchema)
    .mutation(notImplemented),
  remove: protectedProcedure
    .input(taskIdParamSchema)
    .output(deleteTaskResultSchema)
    .mutation(notImplemented),
});

export const appContractRouter = t.router({
  ping: publicProcedure.output(trpcPingOutputSchema).query(notImplemented),
  meta: metaContractRouter,
  tasks: tasksContractRouter,
});

export type AppContractRouter = typeof appContractRouter;
export type AppTrpcHandlers = InferRouterHandlers<AppContractRouter>;
export type MetaTrpcHandlers = InferRouterHandlers<
  typeof metaContractRouter,
  ExampleTrpcContext
>;
export type TasksTrpcHandlers = InferRouterHandlers<
  typeof tasksContractRouter,
  ExampleTrpcContext
>;
export type PingProcedureHandler = InferProcedureHandler<
  AppContractRouter['_def']['record']['ping'],
  ExampleTrpcContext
>;
