import 'reflect-metadata';
import type {INestApplication} from '@nestjs/common';
import type {OpenAPIObject} from '@nestjs/swagger';
import {isBaseError} from '@stardustsorcery/lib-common';
import type {StandardTrpcErrorData} from '@stardustsorcery/lib-trpc';
import {
  APP_CORE_MODULE_OPTIONS,
  HealthStateService,
} from '@stardustsorcery/nestjs-lib-appcore';
import {createNestTestApp} from '@stardustsorcery/nestjs-lib-appcore/testing';
import {
  PROBLEM_JSON_CONTENT_TYPE,
  REST_MODULE_OPTIONS,
  getOpenApiDocument,
  setupSwagger,
  type ProblemDetails,
  type ProblemDetailsErrorContext,
} from '@stardustsorcery/nestjs-lib-rest';
import {createNestTrpcClient} from '@stardustsorcery/nestjs-lib-trpc/client';
import {
  TRPC_MODULE_OPTIONS,
  type TrpcErrorHandler,
} from '@stardustsorcery/nestjs-lib-trpc/server';
import {TRPCClientError, type TRPCClient} from '@trpc/client';
import type request from 'supertest';
import {expect} from 'vitest';
import {
  AppModule,
  exampleAppCoreOptions,
  exampleSwaggerOptions,
} from '../app.module.js';
import {exampleTrpcOptions} from '../presentation/trpc/trpc-presentation.module.js';
import type {AppContractRouter} from '../presentation/trpc/trpc.contract.js';
import {TaskUseCase} from '../usecase/task.usecase.js';

export const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const SEEDED_TASK_ID = '11111111-1111-4111-8111-111111111111';
export const MISSING_TASK_ID = '00000000-0000-4000-8000-000000000000';

export type SupertestTarget = Parameters<typeof request>[0];

export interface ExampleApiHarnessOptions {
  readonly swaggerEnabled?: boolean;
}

export interface RecordedRestError {
  readonly status: number;
  readonly code: string | undefined;
  readonly requestId: string | undefined;
  readonly exceptionMessage: string;
  readonly isDomainError: boolean;
}

export interface RecordedTrpcError {
  readonly path: string | undefined;
  readonly code: string;
  readonly message: string;
  readonly isDomainError: boolean;
  readonly causeName: string | undefined;
  readonly domainCode: string | undefined;
  readonly retryable: boolean | undefined;
}

export interface TrpcClientTestOptions {
  readonly headers?: Readonly<Record<string, string>>;
  readonly onResponseHeaders?: (headers: Headers) => void;
}

export interface ExampleApiTestContext {
  readonly app: INestApplication;
  readonly httpServer: SupertestTarget;
  readonly openApiDocument: OpenAPIObject;
  readonly taskUseCase: TaskUseCase;
  readonly healthStateService: HealthStateService;
  readonly restErrors: readonly RecordedRestError[];
  readonly trpcErrors: readonly RecordedTrpcError[];
  createTrpcClient(
    headersOrOptions?: Readonly<Record<string, string>> | TrpcClientTestOptions,
  ): TRPCClient<AppContractRouter>;
  close(): Promise<void>;
}

function isTrpcClientTestOptions(
  arg: Readonly<Record<string, string>> | TrpcClientTestOptions,
): arg is TrpcClientTestOptions {
  return (
    ('onResponseHeaders' in arg &&
      typeof arg.onResponseHeaders === 'function') ||
    ('headers' in arg && typeof arg.headers === 'object')
  );
}

export function expectProblemDetails<
  TProblem extends ProblemDetails = ProblemDetails,
>(
  res: request.Response,
  expectedStatus: number,
  expectedFields?: Partial<TProblem>,
): TProblem {
  expect(res.status).toBe(expectedStatus);
  expect(res.headers['content-type']).toContain(PROBLEM_JSON_CONTENT_TYPE);
  const problem = res.body as TProblem;
  expect(problem.status).toBe(expectedStatus);
  if (expectedFields !== undefined) {
    expect(problem).toMatchObject(expectedFields);
  }
  return problem;
}

export function expectTrpcClientError(
  error: unknown,
  expectedCode: string,
  expectedHttpStatus: number,
): {
  readonly clientError: TRPCClientError<AppContractRouter>;
  readonly data: StandardTrpcErrorData;
} {
  expect(error).toBeInstanceOf(TRPCClientError);
  const clientError = error as TRPCClientError<AppContractRouter>;
  const data: StandardTrpcErrorData | null | undefined = clientError.data;
  if (data === undefined || data === null) {
    throw new Error('Expected TRPCClientError.data to be defined');
  }
  expect(data.code).toBe(expectedCode);
  expect(data.httpStatus).toBe(expectedHttpStatus);
  expect(data.stack).toBeUndefined();
  return {clientError, data};
}

export async function withStubbedMethod<
  TTarget extends object,
  TKey extends keyof TTarget,
>(
  target: TTarget,
  key: TKey,
  replacement: TTarget[TKey],
  fn: () => Promise<void> | void,
): Promise<void> {
  const original = target[key];
  target[key] = replacement;
  try {
    await fn();
  } finally {
    target[key] = original;
  }
}

export async function createExampleApiTestContext(
  harnessOptions: ExampleApiHarnessOptions = {},
): Promise<ExampleApiTestContext> {
  const restErrors: RecordedRestError[] = [];
  const trpcErrors: RecordedTrpcError[] = [];
  const swaggerEnabled = harnessOptions.swaggerEnabled ?? true;

  const testApp = await createNestTestApp(AppModule, {
    customizeBuilder: builder => {
      let customized = builder
        .overrideProvider(REST_MODULE_OPTIONS)
        .useValue({
          logger: false,
          onError: ({
            exception,
            problem,
            status,
            requestId,
          }: ProblemDetailsErrorContext) => {
            restErrors.push({
              status,
              code: problem.code,
              requestId,
              exceptionMessage:
                exception instanceof Error
                  ? exception.message
                  : String(exception),
              isDomainError: isBaseError(exception),
            });
          },
        })
        .overrideProvider(TRPC_MODULE_OPTIONS)
        .useValue({
          ...exampleTrpcOptions,
          logger: false,
          onError: ({path, error}: Parameters<TrpcErrorHandler>[0]) => {
            const domainError = isBaseError(error.cause)
              ? error.cause
              : undefined;
            trpcErrors.push({
              path,
              code: error.code,
              message: error.message,
              isDomainError: domainError !== undefined,
              causeName: domainError?.name,
              domainCode: domainError?.code,
              retryable: domainError?.retryable,
            });
          },
        });

      if (!swaggerEnabled) {
        customized = customized
          .overrideProvider(APP_CORE_MODULE_OPTIONS)
          .useValue({
            ...exampleAppCoreOptions,
            beforeInit: (app: INestApplication) => {
              setupSwagger(app, {
                ...exampleSwaggerOptions,
                enabled: false,
              });
            },
          });
      }

      return customized;
    },
  });

  const openApiDocument = getOpenApiDocument(testApp.app);
  if (openApiDocument === undefined) {
    throw new Error('Expected OpenAPI document to be attached by setupSwagger');
  }

  return {
    app: testApp.app,
    httpServer: testApp.app.getHttpServer() as SupertestTarget,
    openApiDocument,
    taskUseCase: testApp.app.get(TaskUseCase),
    healthStateService: testApp.app.get(HealthStateService),
    restErrors,
    trpcErrors,
    createTrpcClient: headersOrOptions => {
      const resolvedHeaders =
        headersOrOptions === undefined
          ? undefined
          : isTrpcClientTestOptions(headersOrOptions)
            ? headersOrOptions.headers
            : headersOrOptions;
      const onResponseHeaders =
        headersOrOptions !== undefined &&
        isTrpcClientTestOptions(headersOrOptions)
          ? headersOrOptions.onResponseHeaders
          : undefined;

      return createNestTrpcClient<AppContractRouter>({
        url: `${testApp.baseUrl}/trpc`,
        batch: true,
        resolveRequestId: false,
        ...(resolvedHeaders !== undefined
          ? {headers: () => ({...resolvedHeaders})}
          : {}),
        ...(onResponseHeaders !== undefined
          ? {
              fetch: (async (
                input: Parameters<typeof globalThis.fetch>[0],
                init?: Parameters<typeof globalThis.fetch>[1],
              ) => {
                const response = await globalThis.fetch(input, init);
                onResponseHeaders(response.headers);
                return response;
              }) as typeof globalThis.fetch,
            }
          : {}),
      });
    },
    close: () => testApp.close(),
  };
}
