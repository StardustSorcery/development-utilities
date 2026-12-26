import {
  createContractTrpc,
  type InferRouterHandlers,
} from '@stardustsorcery/lib-trpc';
import {z} from 'zod';

/**
 * Request correlation context matching `@stardustsorcery/example-api`'s tRPC context.
 */
export interface ExampleTrpcContext {
  readonly requestId: string;
  readonly actorId?: string;
}

export const taskStatusSchema = z.enum(['todo', 'in_progress', 'done']);
export type TaskStatus = z.output<typeof taskStatusSchema>;

export const taskSchema = z.object({
  id: z.uuid(),
  title: z.string().min(1).max(120),
  description: z.string().max(1000).optional(),
  status: taskStatusSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type TaskDto = z.output<typeof taskSchema>;

export const taskListSchema = z.object({
  items: z.array(taskSchema),
  total: z.number().int().nonnegative(),
});
export type TaskListDto = z.output<typeof taskListSchema>;

export const taskIdParamSchema = z.object({
  id: z.uuid(),
});
export type TaskIdParamDto = z.output<typeof taskIdParamSchema>;

export const listTasksQuerySchema = z.object({
  status: taskStatusSchema.optional(),
  search: z.string().trim().min(1).max(120).optional(),
  limit: z.coerce.number<number | string>().int().min(1).max(100).default(20),
  offset: z.coerce.number<number | string>().int().min(0).default(0),
});
export type ListTasksQueryDto = z.output<typeof listTasksQuerySchema>;

export const createTaskSchema = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).optional(),
  status: taskStatusSchema.default('todo'),
});
export type CreateTaskDto = z.output<typeof createTaskSchema>;

export const updateTaskSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(1000).optional(),
    status: taskStatusSchema.optional(),
  })
  .refine(
    value =>
      value.title !== undefined ||
      value.description !== undefined ||
      value.status !== undefined,
    {
      message: 'At least one field must be provided for update',
    },
  );
export type UpdateTaskDto = z.output<typeof updateTaskSchema>;

export const updateTaskTrpcInputSchema = z.object({
  id: z.uuid(),
  patch: updateTaskSchema,
});

export const deleteTaskResultSchema = z.object({
  deletedId: z.uuid(),
});
export type DeleteTaskResultDto = z.output<typeof deleteTaskResultSchema>;

export const callerRoleSchema = z.enum(['anonymous', 'member']);
export type CallerRole = z.output<typeof callerRoleSchema>;

export const trpcPingOutputSchema = z.object({
  ok: z.literal(true),
  timestamp: z.iso.datetime(),
});
export type TrpcPingOutputDto = z.output<typeof trpcPingOutputSchema>;

export const trpcWhoamiSchema = z.object({
  requestId: z.string().min(1),
  actorId: z.string().nullable(),
  role: callerRoleSchema,
});
export type TrpcWhoamiDto = z.output<typeof trpcWhoamiSchema>;

const t = createContractTrpc<ExampleTrpcContext>();

export const metaContractRouter = t.router({
  whoami: t.procedure.output(trpcWhoamiSchema).query(),
});

export const tasksContractRouter = t.router({
  list: t.procedure.input(listTasksQuerySchema).output(taskListSchema).query(),
  getById: t.procedure.input(taskIdParamSchema).output(taskSchema).query(),
  create: t.procedure.input(createTaskSchema).output(taskSchema).mutation(),
  update: t.procedure
    .input(updateTaskTrpcInputSchema)
    .output(taskSchema)
    .mutation(),
  remove: t.procedure
    .input(taskIdParamSchema)
    .output(deleteTaskResultSchema)
    .mutation(),
});

/**
 * Portable contract router matching `@stardustsorcery/example-api`'s `/trpc` surface,
 * initialized via `createContractTrpc` (`allowOutsideOfServer: true` + `StandardTrpcErrorShape`).
 */
export const exampleContractRouter = t.router({
  ping: t.procedure.output(trpcPingOutputSchema).query(),
  meta: metaContractRouter,
  tasks: tasksContractRouter,
});

export type ExampleContractRouter = typeof exampleContractRouter;
export type ExampleContractHandlers =
  InferRouterHandlers<ExampleContractRouter>;
