import {useLogger} from '@stardustsorcery/vite-react-lib-common';
import {extractTrpcClientErrorData} from '@stardustsorcery/vite-react-lib-trpc';
import {useEffect, useState, type ReactElement} from 'react';
import {useTrpcClient} from '../trpc/client.js';
import type {TaskDto, TaskStatus, TrpcWhoamiDto} from '../trpc/contract.js';
import {TrpcErrorBanner} from './trpc-error-banner.js';

/**
 * Interactive task management board demonstrating `useTrpcClient()`, `useLogger()`,
 * HTTP query batching (`meta.whoami` + `tasks.list`), mutations (`tasks.create`, `tasks.remove`),
 * and structured error extraction via `extractTrpcClientErrorData`.
 */
export function TaskBoard(): ReactElement {
  const trpc = useTrpcClient();
  const logger = useLogger({component: 'TaskBoard'});

  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [whoami, setWhoami] = useState<TrpcWhoamiDto | undefined>(undefined);
  const [tasks, setTasks] = useState<readonly TaskDto[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<unknown>(undefined);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<TaskStatus>('todo');

  useEffect(() => {
    let cancelled = false;

    const loadInitialSnapshot = async (): Promise<void> => {
      try {
        const [whoamiResult, listResult] = await Promise.all([
          trpc.meta.whoami.query(),
          trpc.tasks.list.query({}),
        ]);
        if (cancelled) {
          return;
        }
        setWhoami(whoamiResult);
        setTasks(listResult.items);
        setTotal(listResult.total);
        setError(undefined);
        logger.info('Loaded task board snapshot', {
          total: listResult.total,
          requestId: whoamiResult.requestId,
          role: whoamiResult.role,
        });
      } catch (caught) {
        if (cancelled) {
          return;
        }
        const errorData = extractTrpcClientErrorData(caught);
        logger.warn('Failed to load task board snapshot', {
          ...(errorData?.appCode !== undefined
            ? {appCode: errorData.appCode}
            : {}),
          ...(errorData?.requestId !== undefined
            ? {requestId: errorData.requestId}
            : {}),
          error: caught,
        });
        setError(caught);
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    void loadInitialSnapshot();

    return () => {
      cancelled = true;
    };
  }, [logger, trpc]);

  const handleRefresh = async (): Promise<void> => {
    setIsLoading(true);
    try {
      const [whoamiResult, listResult] = await Promise.all([
        trpc.meta.whoami.query(),
        trpc.tasks.list.query({}),
      ]);
      setWhoami(whoamiResult);
      setTasks(listResult.items);
      setTotal(listResult.total);
      setError(undefined);
      logger.info('Refreshed task board snapshot', {
        total: listResult.total,
        requestId: whoamiResult.requestId,
      });
    } catch (caught) {
      const errorData = extractTrpcClientErrorData(caught);
      logger.warn('Failed to refresh task board snapshot', {
        ...(errorData?.appCode !== undefined
          ? {appCode: errorData.appCode}
          : {}),
        ...(errorData?.requestId !== undefined
          ? {requestId: errorData.requestId}
          : {}),
        error: caught,
      });
      setError(caught);
    } finally {
      setIsLoading(false);
    }
  };

  const handleCreateTask = async (): Promise<void> => {
    setIsSubmitting(true);
    try {
      const trimmedDescription = description.trim();
      const created = await trpc.tasks.create.mutate({
        title,
        ...(trimmedDescription !== '' ? {description: trimmedDescription} : {}),
        status,
      });
      setTasks(prev => [...prev, created]);
      setTotal(prev => prev + 1);
      setTitle('');
      setDescription('');
      setStatus('todo');
      setError(undefined);
      logger.info('Task created', {
        taskId: created.id,
        status: created.status,
      });
    } catch (caught) {
      const errorData = extractTrpcClientErrorData(caught);
      logger.warn('Failed to create task', {
        ...(errorData?.appCode !== undefined
          ? {appCode: errorData.appCode}
          : {}),
        ...(errorData?.requestId !== undefined
          ? {requestId: errorData.requestId}
          : {}),
        error: caught,
      });
      setError(caught);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRemoveTask = async (taskId: string): Promise<void> => {
    try {
      const removed = await trpc.tasks.remove.mutate({id: taskId});
      setTasks(prev => prev.filter(item => item.id !== removed.deletedId));
      setTotal(prev => Math.max(0, prev - 1));
      setError(undefined);
      logger.info('Task removed', {taskId: removed.deletedId});
    } catch (caught) {
      const errorData = extractTrpcClientErrorData(caught);
      logger.warn('Failed to remove task', {
        taskId,
        ...(errorData?.appCode !== undefined
          ? {appCode: errorData.appCode}
          : {}),
        ...(errorData?.requestId !== undefined
          ? {requestId: errorData.requestId}
          : {}),
        error: caught,
      });
      setError(caught);
    }
  };

  return (
    <section aria-label="Task workspace">
      {whoami !== undefined ? (
        <div aria-label="Session correlation">
          <span>Role: </span>
          <strong data-testid="whoami-role">{whoami.role}</strong>
          <span> | Last Request ID: </span>
          <code data-testid="whoami-request-id">{whoami.requestId}</code>
        </div>
      ) : null}

      {error !== undefined ? (
        <TrpcErrorBanner
          error={error}
          onDismiss={() => {
            setError(undefined);
          }}
        />
      ) : null}

      <form
        aria-label="Create task"
        onSubmit={event => {
          event.preventDefault();
          void handleCreateTask();
        }}
      >
        <div>
          <label htmlFor="task-title">Task title</label>
          <input
            id="task-title"
            name="title"
            type="text"
            value={title}
            onChange={event => {
              setTitle(event.target.value);
            }}
          />
        </div>
        <div>
          <label htmlFor="task-description">Description</label>
          <input
            id="task-description"
            name="description"
            type="text"
            value={description}
            onChange={event => {
              setDescription(event.target.value);
            }}
          />
        </div>
        <div>
          <label htmlFor="task-status">Status</label>
          <select
            id="task-status"
            name="status"
            value={status}
            onChange={event => {
              setStatus(event.target.value as TaskStatus);
            }}
          >
            <option value="todo">todo</option>
            <option value="in_progress">in_progress</option>
            <option value="done">done</option>
          </select>
        </div>
        <button type="submit" disabled={isSubmitting}>
          Add task
        </button>
      </form>

      <div>
        <h2>{`Tasks (${total})`}</h2>
        <button
          type="button"
          onClick={() => {
            void handleRefresh();
          }}
        >
          Refresh tasks
        </button>
      </div>

      {isLoading ? (
        <p data-testid="tasks-loading">Loading tasks...</p>
      ) : tasks.length === 0 ? (
        <p data-testid="tasks-empty">No tasks registered.</p>
      ) : (
        <ul aria-label="Task list">
          {tasks.map(task => (
            <li key={task.id}>
              <strong>{task.title}</strong>
              <span>{` [${task.status}]`}</span>
              {task.description !== undefined ? (
                <p>{task.description}</p>
              ) : null}
              <button
                type="button"
                aria-label={`Delete ${task.title}`}
                onClick={() => {
                  void handleRemoveTask(task.id);
                }}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
