import {z} from 'zod';

export const taskStatusSchema = z.enum(['todo', 'in_progress', 'done']);
export type TaskStatusDto = z.output<typeof taskStatusSchema>;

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
  id: z.uuid().describe('Task UUID'),
});
export type TaskIdParamDto = z.output<typeof taskIdParamSchema>;

export const listTasksInputSchema = z.object({
  status: taskStatusSchema.optional().describe('Filter tasks by status'),
  search: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe('Case-insensitive keyword filter for title or description'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe('Maximum number of tasks to return'),
  offset: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe('Number of tasks to skip'),
});
export type ListTasksTrpcInputDto = z.output<typeof listTasksInputSchema>;

export const listTasksQuerySchema = z.object({
  status: taskStatusSchema.optional().describe('Filter tasks by status'),
  search: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe('Case-insensitive keyword filter for title or description'),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(20)
    .describe('Maximum number of tasks to return'),
  offset: z.coerce
    .number()
    .int()
    .min(0)
    .default(0)
    .describe('Number of tasks to skip'),
});
export type ListTasksQueryDto = z.output<typeof listTasksQuerySchema>;

export const createTaskSchema = z.object({
  title: z.string().trim().min(1).max(120).describe('Unique task title'),
  description: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .describe('Optional task details'),
  status: taskStatusSchema.default('todo').describe('Initial task status'),
});
export type CreateTaskDto = z.output<typeof createTaskSchema>;

export const createTaskTrpcInputSchema = z.object({
  title: z.string().trim().min(1).max(120).describe('Unique task title'),
  description: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .describe('Optional task details'),
  status: taskStatusSchema.optional().describe('Initial task status'),
});
export type CreateTaskTrpcInputDto = z.output<typeof createTaskTrpcInputSchema>;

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
  id: z.uuid().describe('Task UUID'),
  patch: updateTaskSchema,
});
export type UpdateTaskTrpcInputDto = z.output<typeof updateTaskTrpcInputSchema>;

export const deleteTaskResultSchema = z.object({
  deletedId: z.uuid(),
});
export type DeleteTaskResultDto = z.output<typeof deleteTaskResultSchema>;

export const httpErrorResponseSchema = z.object({
  statusCode: z.number().int(),
  error: z.string().optional(),
  message: z.string(),
});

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
