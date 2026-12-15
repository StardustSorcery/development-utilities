import {
  stubMutation,
  stubQuery,
  type InferRouterHandlers,
  type InferRouterProcedureHandler,
} from '@stardustsorcery/lib-trpc';
import {initTRPC, TRPCError} from '@trpc/server';
import {
  createTaskSchema,
  deleteTaskResultSchema,
  listTasksQuerySchema,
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
  whoami: stubQuery(publicProcedure.output(trpcWhoamiSchema)),
});

export const tasksContractRouter = t.router({
  list: stubQuery(
    publicProcedure.input(listTasksQuerySchema).output(taskListSchema),
  ),
  getById: stubQuery(
    publicProcedure.input(taskIdParamSchema).output(taskSchema),
  ),
  create: stubMutation(
    protectedProcedure.input(createTaskSchema).output(taskSchema),
  ),
  update: stubMutation(
    protectedProcedure.input(updateTaskTrpcInputSchema).output(taskSchema),
  ),
  remove: stubMutation(
    protectedProcedure.input(taskIdParamSchema).output(deleteTaskResultSchema),
  ),
});

export const appContractRouter = t.router({
  ping: stubQuery(publicProcedure.output(trpcPingOutputSchema)),
  meta: metaContractRouter,
  tasks: tasksContractRouter,
});

export type AppContractRouter = typeof appContractRouter;
export type AppTrpcHandlers = InferRouterHandlers<AppContractRouter>;
export type MetaTrpcHandlers = InferRouterHandlers<typeof metaContractRouter>;
export type TasksTrpcHandlers = InferRouterHandlers<typeof tasksContractRouter>;
export type PingProcedureHandler = InferRouterProcedureHandler<
  AppContractRouter,
  'ping'
>;
