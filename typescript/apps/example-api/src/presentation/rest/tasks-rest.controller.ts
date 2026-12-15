import {Controller, Delete, Get, HttpStatus, Patch, Post} from '@nestjs/common';
import {ApiOperation, ApiTags} from '@nestjs/swagger';
import {
  ApiProblemResponse,
  ZodBody,
  ZodParams,
  ZodQuery,
  ZodResponse,
} from '@stardustsorcery/nestjs-lib-appcore-rest';
import {TaskUseCase} from '../../usecase/task.usecase.js';
import {
  createTaskSchema,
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
  @ApiProblemResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Task not found',
  })
  findOne(@ZodParams(taskIdParamSchema) params: TaskIdParamDto): TaskDto {
    return this.taskUseCase.findById(params.id);
  }

  @Post()
  @ApiOperation({summary: 'Create a new task'})
  @ZodResponse({
    status: HttpStatus.CREATED,
    description: 'Task created',
    schema: taskSchema,
  })
  @ApiProblemResponse({
    status: HttpStatus.CONFLICT,
    description: 'Duplicate task title',
  })
  create(
    @ZodBody(createTaskSchema, {description: 'Task creation payload'})
    body: CreateTaskDto,
  ): TaskDto {
    return this.taskUseCase.create(body);
  }

  @Patch(':id')
  @ApiOperation({summary: 'Update an existing task'})
  @ZodResponse({
    status: HttpStatus.OK,
    description: 'Task updated',
    schema: taskSchema,
  })
  @ApiProblemResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Task not found',
  })
  @ApiProblemResponse({
    status: HttpStatus.CONFLICT,
    description: 'Duplicate task title',
  })
  update(
    @ZodParams(taskIdParamSchema) params: TaskIdParamDto,
    @ZodBody(updateTaskSchema, {
      description: 'Task fields to update',
      errorMessage: 'Task update payload validation failed',
    })
    body: UpdateTaskDto,
  ): TaskDto {
    return this.taskUseCase.update(params.id, body);
  }

  @Delete(':id')
  @ApiOperation({summary: 'Delete a task'})
  @ZodResponse({
    status: HttpStatus.NO_CONTENT,
    description: 'Task deleted',
  })
  @ApiProblemResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Task not found',
  })
  remove(
    @ZodParams(taskIdParamSchema, {
      errorMessage: 'Invalid task UUID parameter',
    })
    params: TaskIdParamDto,
  ): void {
    this.taskUseCase.remove(params.id);
  }
}
