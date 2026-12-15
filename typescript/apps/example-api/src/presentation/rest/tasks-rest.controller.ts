import {
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Patch,
  Post,
} from '@nestjs/common';
import {ApiOperation, ApiResponse, ApiTags} from '@nestjs/swagger';
import {ResourceNotFoundError} from '@stardustsorcery/lib-common';
import {
  ZodBody,
  ZodParams,
  ZodQuery,
  ZodResponse,
  httpErrorOpenApiSchema,
} from '@stardustsorcery/nestjs-lib-appcore-rest';
import {DuplicateTaskTitleError} from '../../usecase/errors/duplicate-task-title.error.js';
import {TaskUseCase} from '../../usecase/task.usecase.js';
import {
  createTaskSchema,
  httpErrorResponseSchema,
  listTasksQuerySchema,
  taskIdParamSchema,
  taskListSchema,
  taskSchema,
  updateTaskSchema,
  type CreateTaskDto,
  type ListTasksQueryDto,
  type TaskDto,
  type TaskIdParamDto,
  type TaskListDto,
  type UpdateTaskDto,
} from '../schemas/task.schemas.js';

@ApiTags('Tasks')
@Controller('tasks')
export class TasksRestController {
  constructor(private readonly taskUseCase: TaskUseCase) {}

  @Get()
  @ApiOperation({summary: 'List tasks with optional filtering and pagination'})
  @ZodResponse({
    status: HttpStatus.OK,
    description: 'Paginated list of tasks',
    schema: taskListSchema,
  })
  list(@ZodQuery(listTasksQuerySchema) query: ListTasksQueryDto): TaskListDto {
    return this.taskUseCase.list(query);
  }

  @Get('raw')
  @ApiOperation({
    summary:
      'List raw tasks without runtime response parsing (validate: false)',
  })
  @ZodResponse({
    status: HttpStatus.OK,
    description: 'Raw task list (runtime response validation skipped)',
    schema: taskListSchema,
    validate: false,
  })
  listRaw(): TaskListDto {
    return this.taskUseCase.listAllRaw();
  }

  @Get(':id')
  @ApiOperation({summary: 'Get a task by ID'})
  @ZodResponse({
    status: HttpStatus.OK,
    description: 'Task found',
    schema: taskSchema,
  })
  @ZodResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Task not found',
    schema: httpErrorResponseSchema,
  })
  findOne(@ZodParams(taskIdParamSchema) params: TaskIdParamDto): TaskDto {
    try {
      return this.taskUseCase.findById(params.id);
    } catch (error) {
      if (error instanceof ResourceNotFoundError) {
        throw new NotFoundException(error.message, {cause: error});
      }
      throw error;
    }
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({summary: 'Create a new task'})
  @ZodResponse({
    status: HttpStatus.CREATED,
    description: 'Task created',
    schema: taskSchema,
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description: 'Duplicate task title',
    schema: httpErrorOpenApiSchema,
  })
  create(
    @ZodBody(createTaskSchema, {description: 'Task creation payload'})
    body: CreateTaskDto,
  ): TaskDto {
    try {
      return this.taskUseCase.create(body);
    } catch (error) {
      if (error instanceof DuplicateTaskTitleError) {
        throw new ConflictException(error.message, {cause: error});
      }
      throw error;
    }
  }

  @Patch(':id')
  @ApiOperation({summary: 'Update an existing task'})
  @ZodResponse({
    status: HttpStatus.OK,
    description: 'Task updated',
    schema: taskSchema,
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Task not found',
    schema: httpErrorOpenApiSchema,
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description: 'Duplicate task title',
    schema: httpErrorOpenApiSchema,
  })
  update(
    @ZodParams(taskIdParamSchema) params: TaskIdParamDto,
    @ZodBody(updateTaskSchema, {
      description: 'Task fields to update',
      errorMessage: 'Task update payload validation failed',
    })
    body: UpdateTaskDto,
  ): TaskDto {
    try {
      return this.taskUseCase.update(params.id, body);
    } catch (error) {
      if (error instanceof ResourceNotFoundError) {
        throw new NotFoundException(error.message, {cause: error});
      }
      if (error instanceof DuplicateTaskTitleError) {
        throw new ConflictException(error.message, {cause: error});
      }
      throw error;
    }
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({summary: 'Delete a task'})
  @ApiResponse({
    status: HttpStatus.NO_CONTENT,
    description: 'Task deleted',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Task not found',
    schema: httpErrorOpenApiSchema,
  })
  remove(
    @ZodParams(taskIdParamSchema, {
      errorMessage: 'Invalid task UUID parameter',
    })
    params: TaskIdParamDto,
  ): void {
    try {
      this.taskUseCase.remove(params.id);
    } catch (error) {
      if (error instanceof ResourceNotFoundError) {
        throw new NotFoundException(error.message, {cause: error});
      }
      throw error;
    }
  }
}
