import {Injectable, Optional} from '@nestjs/common';
import {ResourceNotFoundError} from '@stardustsorcery/lib-common';
import {RequestContextService} from '@stardustsorcery/nestjs-lib-appcore';
import {randomUUID} from 'node:crypto';
import {DuplicateTaskTitleError} from './errors/duplicate-task-title.error.js';

export type TaskStatus = 'todo' | 'in_progress' | 'done';

export interface TaskEntity {
  readonly id: string;
  readonly title: string;
  readonly description?: string | undefined;
  readonly status: TaskStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface TaskRecord extends TaskEntity {
  readonly internalRevision: number;
  readonly internalLastActor: string;
  readonly internalLastRequestId?: string | undefined;
}

export interface TaskListResult {
  readonly items: TaskEntity[];
  readonly total: number;
}

export interface ListTasksParams {
  readonly status?: TaskStatus | undefined;
  readonly search?: string | undefined;
  readonly limit: number;
  readonly offset: number;
}

export interface CreateTaskParams {
  readonly title: string;
  readonly description?: string | undefined;
  readonly status: TaskStatus;
}

export interface UpdateTaskParams {
  readonly title?: string | undefined;
  readonly description?: string | undefined;
  readonly status?: TaskStatus | undefined;
}

@Injectable()
export class TaskUseCase {
  private readonly tasks = new Map<string, TaskRecord>();
  private storageHealthy = true;

  constructor(
    @Optional()
    private readonly requestContext?: RequestContextService,
  ) {
    this.seedInitialTasks();
  }

  isStorageHealthy(): boolean {
    return this.storageHealthy;
  }

  setStorageHealthy(healthy: boolean): void {
    this.storageHealthy = healthy;
  }

  list(params: ListTasksParams): TaskListResult {
    const normalizedSearch = params.search?.toLowerCase();
    const filtered = [...this.tasks.values()].filter(task => {
      if (params.status !== undefined && task.status !== params.status) {
        return false;
      }
      if (normalizedSearch !== undefined) {
        const inTitle = task.title.toLowerCase().includes(normalizedSearch);
        const inDescription = (task.description ?? '')
          .toLowerCase()
          .includes(normalizedSearch);
        return inTitle || inDescription;
      }
      return true;
    });

    return {
      items: filtered.slice(params.offset, params.offset + params.limit),
      total: filtered.length,
    };
  }

  listAllRaw(): TaskListResult {
    const items = [...this.tasks.values()];
    return {
      items,
      total: items.length,
    };
  }

  findById(id: string): TaskEntity {
    const task = this.tasks.get(id);
    if (!task) {
      throw new ResourceNotFoundError('Task', id);
    }
    return task;
  }

  create(params: CreateTaskParams, actorId = 'rest-anonymous'): TaskEntity {
    const duplicate = [...this.tasks.values()].find(
      existing => existing.title.toLowerCase() === params.title.toLowerCase(),
    );
    if (duplicate) {
      throw new DuplicateTaskTitleError(params.title);
    }

    const now = new Date().toISOString();
    const activeRequestId = this.requestContext?.getRequestId();
    const record: TaskRecord = {
      id: randomUUID(),
      title: params.title,
      ...(params.description !== undefined
        ? {description: params.description}
        : {}),
      status: params.status,
      createdAt: now,
      updatedAt: now,
      internalRevision: 1,
      internalLastActor: actorId,
      ...(activeRequestId !== undefined
        ? {internalLastRequestId: activeRequestId}
        : {}),
    };

    this.tasks.set(record.id, record);
    return record;
  }

  update(
    id: string,
    params: UpdateTaskParams,
    actorId = 'rest-anonymous',
  ): TaskEntity {
    const existing = this.tasks.get(id);
    if (!existing) {
      throw new ResourceNotFoundError('Task', id);
    }

    if (params.title !== undefined) {
      const targetTitle = params.title.toLowerCase();
      const duplicate = [...this.tasks.values()].find(
        task => task.id !== id && task.title.toLowerCase() === targetTitle,
      );
      if (duplicate) {
        throw new DuplicateTaskTitleError(params.title);
      }
    }

    const activeRequestId = this.requestContext?.getRequestId();
    const updated: TaskRecord = {
      ...existing,
      ...(params.title !== undefined ? {title: params.title} : {}),
      ...(params.description !== undefined
        ? {description: params.description}
        : {}),
      ...(params.status !== undefined ? {status: params.status} : {}),
      updatedAt: new Date().toISOString(),
      internalRevision: existing.internalRevision + 1,
      internalLastActor: actorId,
      ...(activeRequestId !== undefined
        ? {internalLastRequestId: activeRequestId}
        : {}),
    };

    this.tasks.set(id, updated);
    return updated;
  }

  remove(id: string): void {
    this.findById(id);
    this.tasks.delete(id);
  }

  inspectRecord(id: string): TaskRecord | undefined {
    return this.tasks.get(id);
  }

  private seedInitialTasks(): void {
    const now = new Date().toISOString();
    const seeds: readonly TaskRecord[] = [
      {
        id: '11111111-1111-4111-8111-111111111111',
        title: 'Separate UseCase and Presentation errors',
        description:
          'Translate semantic UseCase errors automatically into REST Problem Details and tRPC errors',
        status: 'in_progress',
        createdAt: now,
        updatedAt: now,
        internalRevision: 1,
        internalLastActor: 'system-seed',
      },
      {
        id: '22222222-2222-4222-8222-222222222222',
        title: 'Verify OpenAPI schema generation',
        description: 'Generate OpenAPI 3.0 schemas from Zod definitions',
        status: 'todo',
        createdAt: now,
        updatedAt: now,
        internalRevision: 1,
        internalLastActor: 'system-seed',
      },
    ];

    for (const seed of seeds) {
      this.tasks.set(seed.id, seed);
    }
  }
}
