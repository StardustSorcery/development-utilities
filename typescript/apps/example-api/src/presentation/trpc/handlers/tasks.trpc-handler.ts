import {Injectable} from '@nestjs/common';
import {ResourceNotFoundError} from '@stardustsorcery/lib-common';
import {TRPCError} from '@trpc/server';
import {DuplicateTaskTitleError} from '../../../usecase/errors/duplicate-task-title.error.js';
import {TaskUseCase} from '../../../usecase/task.usecase.js';
import type {
  CreateTaskDto,
  DeleteTaskResultDto,
  ListTasksQueryDto,
  TaskDto,
  TaskListDto,
} from '../../schemas/task.schemas.js';
import type {TasksTrpcHandlers} from '../trpc.contract.js';

@Injectable()
export class TasksTrpcHandler implements TasksTrpcHandlers {
  constructor(private readonly taskUseCase: TaskUseCase) {}

  list({input}: Parameters<TasksTrpcHandlers['list']>[0]): TaskListDto {
    // @trpc/server の BuiltProcedure 型はクライアント入力型（z.input）のみ保持するが、
    // 実行時の resolver には Zod バリデータ適用後（default 解決済み）の z.output が渡される。
    return this.taskUseCase.list(input as ListTasksQueryDto);
  }

  getById({input}: Parameters<TasksTrpcHandlers['getById']>[0]): TaskDto {
    try {
      return this.taskUseCase.findById(input.id);
    } catch (error) {
      if (error instanceof ResourceNotFoundError) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: error.message,
          cause: error,
        });
      }
      throw error;
    }
  }

  create({input, ctx}: Parameters<TasksTrpcHandlers['create']>[0]): TaskDto {
    try {
      return this.taskUseCase.create(input as CreateTaskDto, ctx.actorId);
    } catch (error) {
      if (error instanceof DuplicateTaskTitleError) {
        throw new TRPCError({
          code: 'CONFLICT',
          message: error.message,
          cause: error,
        });
      }
      throw error;
    }
  }

  update({input, ctx}: Parameters<TasksTrpcHandlers['update']>[0]): TaskDto {
    try {
      return this.taskUseCase.update(input.id, input.patch, ctx.actorId);
    } catch (error) {
      if (error instanceof ResourceNotFoundError) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: error.message,
          cause: error,
        });
      }
      if (error instanceof DuplicateTaskTitleError) {
        throw new TRPCError({
          code: 'CONFLICT',
          message: error.message,
          cause: error,
        });
      }
      throw error;
    }
  }

  remove({
    input,
  }: Parameters<TasksTrpcHandlers['remove']>[0]): DeleteTaskResultDto {
    try {
      this.taskUseCase.remove(input.id);
      return {deletedId: input.id};
    } catch (error) {
      if (error instanceof ResourceNotFoundError) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: error.message,
          cause: error,
        });
      }
      throw error;
    }
  }
}
