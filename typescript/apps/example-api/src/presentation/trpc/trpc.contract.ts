import {
  createContractTrpc,
  type InferRouterHandlers,
  type InferRouterProcedureHandler,
} from '@stardustsorcery/lib-trpc';
import {TRPCError} from '@trpc/server';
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

const t = createContractTrpc<ExampleTrpcContext, ExampleProcedureMeta>();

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
  whoami: publicProcedure.output(trpcWhoamiSchema).query(),
});

export const tasksContractRouter = t.router({
  list: publicProcedure
    .input(listTasksQuerySchema)
    .output(taskListSchema)
    .query(),
  getById: publicProcedure.input(taskIdParamSchema).output(taskSchema).query(),
  create: protectedProcedure
    .input(createTaskSchema)
    .output(taskSchema)
    .mutation(),
  update: protectedProcedure
    .input(updateTaskTrpcInputSchema)
    .output(taskSchema)
    .mutation(),
  remove: protectedProcedure
    .input(taskIdParamSchema)
    .output(deleteTaskResultSchema)
    .mutation(),
});

export const appContractRouter = t.router({
  ping: publicProcedure.output(trpcPingOutputSchema).query(),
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
