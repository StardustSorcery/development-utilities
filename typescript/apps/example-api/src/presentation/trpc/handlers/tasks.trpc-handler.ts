import {Injectable} from '@nestjs/common';
import {TaskUseCase} from '../../../usecase/task.usecase.js';
import type {
  DeleteTaskResultDto,
  TaskDto,
  TaskListDto,
} from '../../schemas/task.schemas.js';
import type {TasksTrpcHandlers} from '../trpc.contract.js';

@Injectable()
export class TasksTrpcHandler implements TasksTrpcHandlers {
  constructor(private readonly taskUseCase: TaskUseCase) {}

  list({input}: Parameters<TasksTrpcHandlers['list']>[0]): TaskListDto {
    return this.taskUseCase.list(input);
  }

  getById({input}: Parameters<TasksTrpcHandlers['getById']>[0]): TaskDto {
    return this.taskUseCase.findById(input.id);
  }

  create({input, ctx}: Parameters<TasksTrpcHandlers['create']>[0]): TaskDto {
    return this.taskUseCase.create(input, ctx.actorId);
  }

  update({input, ctx}: Parameters<TasksTrpcHandlers['update']>[0]): TaskDto {
    return this.taskUseCase.update(input.id, input.patch, ctx.actorId);
  }

  remove({
    input,
  }: Parameters<TasksTrpcHandlers['remove']>[0]): DeleteTaskResultDto {
    this.taskUseCase.remove(input.id);
    return {deletedId: input.id};
  }
}
