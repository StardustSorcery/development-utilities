import {
  ConflictError,
  InternalError,
  REQUEST_ID_HEADER,
  ResourceNotFoundError,
  UnauthorizedError,
  resolveRequestId,
} from '@stardustsorcery/lib-common';
import {implementRouter} from '@stardustsorcery/lib-trpc';
import {
  renderWithAppCore,
  type RenderWithAppCoreOptions,
  type RenderWithAppCoreResult,
} from '@stardustsorcery/vite-react-lib-appcore/testing';
import {fetchRequestHandler} from '@trpc/server/adapters/fetch';
import {createElement, type ReactNode} from 'react';
import {App} from '../app.js';
import {AppErrorFallback} from '../components/app-error-fallback.js';
import {
  RuntimeConfigProvider,
  webConfigSchema,
  type WebConfig,
} from '../config/web-config.js';
import {
  TrpcClientProvider,
  createExampleTrpcClient,
  type ExampleTrpcClient,
} from '../trpc/client.js';
import {
  exampleContractRouter,
  type ExampleTrpcContext,
  type TaskDto,
} from '../trpc/contract.js';

export interface RecordedTrpcFetchCall {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
}

export interface InMemoryTrpcBackendOptions {
  readonly initialTasks?: readonly TaskDto[];
  readonly endpoint?: string;
  readonly simulateCreateInternalFailure?: boolean;
}

export interface InMemoryTrpcBackendSuite {
  readonly calls: readonly RecordedTrpcFetchCall[];
  readonly fetch: typeof globalThis.fetch;
  readonly getTasks: () => readonly TaskDto[];
  readonly setSimulateCreateInternalFailure: (enabled: boolean) => void;
}

const DEFAULT_SEED_TASKS: readonly TaskDto[] = Object.freeze([
  {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'Configure Vite React presets',
    description: 'Verify 1-line tsconfig and 4-line .mjs presets',
    status: 'done',
    createdAt: '2026-04-01T00:00:00.000Z',
    updatedAt: '2026-04-01T00:00:00.000Z',
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    title: 'Integrate L4 startWebApp kernel',
    status: 'in_progress',
    createdAt: '2026-04-01T01:00:00.000Z',
    updatedAt: '2026-04-01T01:00:00.000Z',
  },
]);

/**
 * Creates an in-memory HTTP `fetch` stub executing `@stardustsorcery/lib-trpc`'s
 * `implementRouter(exampleContractRouter, ...)` through `@trpc/server`'s `fetchRequestHandler`,
 * returning genuine tRPC v11 batch JSON responses (`StandardTrpcErrorShape` on errors) and
 * recording every outbound `Request` (`url`, `method`, `headers`).
 */
export function createInMemoryTrpcBackend(
  options: InMemoryTrpcBackendOptions = {},
): InMemoryTrpcBackendSuite {
  const endpoint = options.endpoint ?? '/trpc';
  const calls: RecordedTrpcFetchCall[] = [];
  const tasks: TaskDto[] = [...(options.initialTasks ?? DEFAULT_SEED_TASKS)];
  let simulateCreateInternalFailure =
    options.simulateCreateInternalFailure ?? false;
  let nextSeq = 1;

  const router = implementRouter(exampleContractRouter, {
    ping: () => ({
      ok: true as const,
      timestamp: '2026-04-01T12:00:00.000Z',
    }),
    meta: {
      whoami: ({ctx}) => ({
        requestId: ctx.requestId,
        actorId: ctx.actorId ?? null,
        role:
          ctx.actorId !== undefined
            ? ('member' as const)
            : ('anonymous' as const),
      }),
    },
    tasks: {
      list: ({input}) => {
        const filtered = tasks.filter(task => {
          if (input.status !== undefined && task.status !== input.status) {
            return false;
          }
          if (input.search !== undefined) {
            const needle = input.search.toLowerCase();
            const inTitle = task.title.toLowerCase().includes(needle);
            const inDesc =
              task.description?.toLowerCase().includes(needle) ?? false;
            return inTitle || inDesc;
          }
          return true;
        });
        return {
          items: filtered.slice(input.offset, input.offset + input.limit),
          total: filtered.length,
        };
      },
      getById: ({input}) => {
        const found = tasks.find(item => item.id === input.id);
        if (found === undefined) {
          throw new ResourceNotFoundError(`Task ${input.id} was not found`, {
            code: 'TASK_NOT_FOUND',
          });
        }
        return found;
      },
      create: ({ctx, input}) => {
        if (ctx.actorId === undefined) {
          throw new UnauthorizedError(
            'Header x-actor-id is required to create tasks',
            {
              code: 'ACTOR_REQUIRED',
            },
          );
        }
        if (simulateCreateInternalFailure) {
          throw new InternalError(
            'Database connection pool exhausted at 10.0.4.19:5432',
          );
        }
        const normalizedTitle = input.title.trim().toLowerCase();
        const duplicate = tasks.some(
          existing => existing.title.trim().toLowerCase() === normalizedTitle,
        );
        if (duplicate) {
          throw new ConflictError(
            `Task with title "${input.title}" already exists`,
            {
              code: 'DUPLICATE_TASK_TITLE',
            },
          );
        }

        const seqHex = String(nextSeq).padStart(12, '0');
        nextSeq += 1;
        const nowIso = '2026-04-01T12:30:00.000Z';
        const created: TaskDto = {
          id: `33333333-3333-4333-8333-${seqHex}`,
          title: input.title,
          ...(input.description !== undefined
            ? {description: input.description}
            : {}),
          status: input.status,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        tasks.push(created);
        return created;
      },
      update: ({ctx, input}) => {
        if (ctx.actorId === undefined) {
          throw new UnauthorizedError(
            'Header x-actor-id is required to update tasks',
            {
              code: 'ACTOR_REQUIRED',
            },
          );
        }
        const index = tasks.findIndex(item => item.id === input.id);
        const current = tasks[index];
        if (current === undefined) {
          throw new ResourceNotFoundError(`Task ${input.id} was not found`, {
            code: 'TASK_NOT_FOUND',
          });
        }
        const updated: TaskDto = {
          ...current,
          ...(input.patch.title !== undefined
            ? {title: input.patch.title}
            : {}),
          ...(input.patch.description !== undefined
            ? {description: input.patch.description}
            : {}),
          ...(input.patch.status !== undefined
            ? {status: input.patch.status}
            : {}),
          updatedAt: '2026-04-01T13:00:00.000Z',
        };
        tasks[index] = updated;
        return updated;
      },
      remove: ({ctx, input}) => {
        if (ctx.actorId === undefined) {
          throw new UnauthorizedError(
            'Header x-actor-id is required to remove tasks',
            {
              code: 'ACTOR_REQUIRED',
            },
          );
        }
        const index = tasks.findIndex(item => item.id === input.id);
        if (index === -1) {
          throw new ResourceNotFoundError(`Task ${input.id} was not found`, {
            code: 'TASK_NOT_FOUND',
          });
        }
        tasks.splice(index, 1);
        return {deletedId: input.id};
      },
    },
  });

  const customFetch: typeof globalThis.fetch = async (input, init) => {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const absoluteUrl = new URL(rawUrl, 'http://example-web.local').toString();
    const req =
      input instanceof Request
        ? new Request(absoluteUrl, input)
        : new Request(absoluteUrl, init);

    calls.push({
      url: rawUrl,
      method: req.method,
      headers: new Headers(req.headers),
    });

    return fetchRequestHandler({
      endpoint,
      req,
      router,
      createContext: ({req: incomingReq}): ExampleTrpcContext => {
        const rawActor = incomingReq.headers.get('x-actor-id')?.trim();
        return {
          requestId: resolveRequestId(
            incomingReq.headers.get(REQUEST_ID_HEADER),
          ),
          ...(rawActor !== undefined && rawActor !== ''
            ? {actorId: rawActor}
            : {}),
        };
      },
    });
  };

  return {
    calls,
    fetch: customFetch,
    getTasks: () => [...tasks],
    setSimulateCreateInternalFailure: (enabled: boolean) => {
      simulateCreateInternalFailure = enabled;
    },
  };
}

export interface RenderExampleWebAppOptions {
  readonly ui?: ReactNode;
  readonly config?: Partial<WebConfig>;
  readonly backend?: InMemoryTrpcBackendSuite;
  readonly generateRequestId?: () => string;
  readonly appCoreOptions?: Omit<RenderWithAppCoreOptions, 'wrapper'>;
}

export interface RenderedExampleWebApp extends RenderWithAppCoreResult {
  readonly config: WebConfig;
  readonly backend: InMemoryTrpcBackendSuite;
  readonly trpcClient: ExampleTrpcClient;
}

/**
 * Renders `<App />` (or custom `ui`) inside `renderWithAppCore` (`AppCoreProvider` + silent
 * structured test logger) composed with `RuntimeConfigProvider` and `TrpcClientProvider`.
 */
export function renderExampleWebApp(
  options: RenderExampleWebAppOptions = {},
): RenderedExampleWebApp {
  const backend = options.backend ?? createInMemoryTrpcBackend();
  const config = webConfigSchema.parse({
    VITE_APP_PROFILE: 'local',
    VITE_APP_TITLE: 'StardustSorcery Task Console',
    VITE_API_BASE_URL: '/trpc',
    VITE_DEFAULT_ACTOR_ID: 'actor-dev-1',
    ...options.config,
  });

  const trpcClient = createExampleTrpcClient({
    url: config.VITE_API_BASE_URL,
    ...(config.VITE_DEFAULT_ACTOR_ID !== undefined
      ? {defaultActorId: config.VITE_DEFAULT_ACTOR_ID}
      : {}),
    fetch: backend.fetch,
    ...(options.generateRequestId !== undefined
      ? {generateRequestId: options.generateRequestId}
      : {}),
  });

  function ProvidersWrapper({children}: {readonly children: ReactNode}) {
    return createElement(
      RuntimeConfigProvider,
      {config},
      createElement(TrpcClientProvider, {client: trpcClient}, children),
    );
  }

  const renderResult = renderWithAppCore(options.ui ?? createElement(App), {
    fallback: props => createElement(AppErrorFallback, props),
    loggerOptions: {
      bindings: {service: 'example-web'},
    },
    ...options.appCoreOptions,
    wrapper: ProvidersWrapper,
  });

  return {
    ...renderResult,
    config,
    backend,
    trpcClient,
  };
}
