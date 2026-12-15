import {
  BadRequestException,
  ForbiddenException,
  InternalServerErrorException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ForbiddenError,
  InternalError,
  PreconditionFailedError,
  RateLimitError,
  ResourceNotFoundError,
  ServiceUnavailableError,
  TimeoutError,
  UnauthorizedError,
  UnprocessableError,
  UpstreamError,
  ValidationError,
} from '@stardustsorcery/lib-common';
import {
  PROBLEM_JSON_CONTENT_TYPE,
  type ProblemDetails,
  type ValidationProblemDetails,
} from '@stardustsorcery/nestjs-lib-appcore-rest';
import request from 'supertest';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import type {
  TaskDto,
  TaskListDto,
} from '../presentation/schemas/task.schemas.js';
import {DuplicateTaskTitleError} from '../usecase/errors/duplicate-task-title.error.js';
import {
  MISSING_TASK_ID,
  UUID_V4_PATTERN,
  createExampleApiTestContext,
  expectProblemDetails,
  expectTrpcClientError,
  withStubbedMethod,
  type ExampleApiTestContext,
} from './test-harness.js';

describe('Cross-protocol integration (REST /api + tRPC /trpc + Swagger /docs + k8s /livez,/readyz,/startupz)', () => {
  let ctx: ExampleApiTestContext;

  beforeEach(async () => {
    ctx = await createExampleApiTestContext();
  });

  afterEach(async () => {
    await ctx.close();
  });

  it('shares the same singleton TaskUseCase state seamlessly across tRPC and REST operations', async () => {
    const trpcClient = ctx.createTrpcClient({'x-actor-id': 'cross-user'});

    const createdViaTrpc = await trpcClient.tasks.create.mutate({
      title: 'Unify REST and tRPC contracts',
      description: 'Verify shared Zod schemas across transports',
      status: 'todo',
    });

    const getRestRes = await request(ctx.httpServer)
      .get(`/api/tasks/${createdViaTrpc.id}`)
      .expect(200);
    expect(getRestRes.body).toEqual(createdViaTrpc);

    const searchRestRes = await request(ctx.httpServer)
      .get('/api/tasks?search=unify')
      .expect(200);
    const searchRestBody = searchRestRes.body as TaskListDto;
    expect(searchRestBody.total).toBe(1);
    expect(searchRestBody.items[0]?.id).toBe(createdViaTrpc.id);

    const patchRestRes = await request(ctx.httpServer)
      .patch(`/api/tasks/${createdViaTrpc.id}`)
      .send({status: 'in_progress', title: 'Unify REST and tRPC layers'})
      .expect(200);
    const patchedViaRest = patchRestRes.body as TaskDto;

    await expect(
      trpcClient.tasks.getById.query({id: createdViaTrpc.id}),
    ).resolves.toEqual(patchedViaRest);

    await expect(
      trpcClient.tasks.remove.mutate({id: createdViaTrpc.id}),
    ).resolves.toEqual({deletedId: createdViaTrpc.id});

    const deletedRestRes = await request(ctx.httpServer).get(
      `/api/tasks/${createdViaTrpc.id}`,
    );
    expectProblemDetails(deletedRestRes, 404, {code: 'RESOURCE_NOT_FOUND'});
  });

  it('propagates valid x-request-id, generates UUIDs when absent, and rejects malformed/injection x-request-id headers across REST, tRPC, and health probes', async () => {
    const restCreatedAuto = await request(ctx.httpServer)
      .post('/api/tasks')
      .send({title: 'Auto correlation REST'})
      .expect(201);
    const autoRestReqId = restCreatedAuto.headers['x-request-id'];
    expect(autoRestReqId).toMatch(UUID_V4_PATTERN);
    expect(
      ctx.taskUseCase.inspectRecord((restCreatedAuto.body as TaskDto).id)
        ?.internalLastRequestId,
    ).toBe(autoRestReqId);

    const validId = 'trace-2026_12:alpha-01';
    const liveValid = await request(ctx.httpServer)
      .get('/readyz')
      .set('x-request-id', validId)
      .expect(200);
    expect(liveValid.headers['x-request-id']).toBe(validId);

    const restMissing = await request(ctx.httpServer)
      .get(`/api/tasks/${MISSING_TASK_ID}`)
      .set('x-request-id', validId);
    expect(restMissing.headers['x-request-id']).toBe(validId);
    expectProblemDetails(restMissing, 404, {requestId: validId});

    const validHeaderCapture: {requestId: string | null} = {requestId: null};
    const validTrpcClient = ctx.createTrpcClient({
      headers: {'x-request-id': validId, 'x-actor-id': 'corr-user'},
      onResponseHeaders: headers => {
        validHeaderCapture.requestId = headers.get('x-request-id');
      },
    });
    const whoamiValid = await validTrpcClient.meta.whoami.query();
    expect(whoamiValid.requestId).toBe(validId);
    expect(validHeaderCapture.requestId).toBe(validId);

    for (const malformed of [
      '   ',
      'x'.repeat(129),
      'bad id with spaces',
      'evil<script>alert(1)</script>',
      'id-with-tab\tlog-injection',
    ]) {
      const restRes = await request(ctx.httpServer)
        .get(`/api/tasks/${MISSING_TASK_ID}`)
        .set('x-request-id', malformed);
      const safeRestId = restRes.headers['x-request-id'];
      expect(safeRestId).toMatch(UUID_V4_PATTERN);
      expect(safeRestId).not.toBe(malformed.trim());
      expectProblemDetails(restRes, 404, {requestId: safeRestId});

      const healthRes = await request(ctx.httpServer)
        .get('/livez')
        .set('x-request-id', malformed)
        .expect(200);
      expect(healthRes.headers['x-request-id']).toMatch(UUID_V4_PATTERN);

      const hostileCapture: {requestId: string | null} = {requestId: null};
      const hostileTrpcClient = ctx.createTrpcClient({
        headers: {'x-request-id': malformed},
        onResponseHeaders: headers => {
          hostileCapture.requestId = headers.get('x-request-id');
        },
      });
      const whoamiSafe = await hostileTrpcClient.meta.whoami.query();
      expect(whoamiSafe.requestId).toMatch(UUID_V4_PATTERN);
      expect(hostileCapture.requestId).toBe(whoamiSafe.requestId);
    }
  });

  it('maintains strict HTTP status, error code, header, validation issue, and 5xx masking/expose parity across REST and tRPC for all 12 BaseError categories and NestJS HttpException', async () => {
    const trpcHeaderCapture: {retryAfter: string | null} = {retryAfter: null};
    const trpcClient = ctx.createTrpcClient({
      headers: {'x-actor-id': 'parity-user', 'x-request-id': 'req-parity-99'},
      onResponseHeaders: headers => {
        trpcHeaderCapture.retryAfter = headers.get('retry-after');
      },
    });

    interface ParityCase {
      readonly label: string;
      readonly buildError: () => unknown;
      readonly expectedStatus: number;
      readonly expectedTrpcCode: string;
      readonly expectedAppCode: string;
      readonly expectedExposedMessage?: string;
      readonly expectedRetryAfter?: string;
      readonly expectedValidationIssueCount?: number;
      readonly secretSubstringToNeverLeak?: string;
    }

    const parityMatrix: readonly ParityCase[] = [
      {
        label: 'ValidationError (400)',
        buildError: () =>
          new ValidationError('Invalid task search syntax', {
            issues: [{path: 'search', message: 'Unbalanced quote'}],
          }),
        expectedStatus: 400,
        expectedTrpcCode: 'BAD_REQUEST',
        expectedAppCode: 'VALIDATION_FAILED',
        expectedExposedMessage: 'Invalid task search syntax',
        expectedValidationIssueCount: 1,
      },
      {
        label: 'UnprocessableError (422)',
        buildError: () =>
          new UnprocessableError('Archived task cannot be reopened'),
        expectedStatus: 422,
        expectedTrpcCode: 'UNPROCESSABLE_CONTENT',
        expectedAppCode: 'UNPROCESSABLE_CONTENT',
        expectedExposedMessage: 'Archived task cannot be reopened',
      },
      {
        label: 'UnauthorizedError (401)',
        buildError: () => new UnauthorizedError('Session credentials missing'),
        expectedStatus: 401,
        expectedTrpcCode: 'UNAUTHORIZED',
        expectedAppCode: 'UNAUTHORIZED',
        expectedExposedMessage: 'Session credentials missing',
      },
      {
        label: 'ForbiddenError (403)',
        buildError: () => new ForbiddenError('Workspace write access required'),
        expectedStatus: 403,
        expectedTrpcCode: 'FORBIDDEN',
        expectedAppCode: 'FORBIDDEN',
        expectedExposedMessage: 'Workspace write access required',
      },
      {
        label: 'ResourceNotFoundError (404)',
        buildError: () => new ResourceNotFoundError('Task', 'missing-uuid'),
        expectedStatus: 404,
        expectedTrpcCode: 'NOT_FOUND',
        expectedAppCode: 'RESOURCE_NOT_FOUND',
        expectedExposedMessage: "Task 'missing-uuid' was not found",
      },
      {
        label: 'DuplicateTaskTitleError extends ConflictError (409)',
        buildError: () => new DuplicateTaskTitleError('Release 1.0'),
        expectedStatus: 409,
        expectedTrpcCode: 'CONFLICT',
        expectedAppCode: 'DUPLICATE_TASK_TITLE',
        expectedExposedMessage:
          "A task with title 'Release 1.0' already exists",
      },
      {
        label: 'PreconditionFailedError (412)',
        buildError: () =>
          new PreconditionFailedError('If-Match revision mismatch'),
        expectedStatus: 412,
        expectedTrpcCode: 'PRECONDITION_FAILED',
        expectedAppCode: 'PRECONDITION_FAILED',
        expectedExposedMessage: 'If-Match revision mismatch',
      },
      {
        label: 'RateLimitError (429 + Retry-After)',
        buildError: () =>
          new RateLimitError('API rate limit exceeded', {
            retryAfterSeconds: 30,
          }),
        expectedStatus: 429,
        expectedTrpcCode: 'TOO_MANY_REQUESTS',
        expectedAppCode: 'RATE_LIMITED',
        expectedExposedMessage: 'API rate limit exceeded',
        expectedRetryAfter: '30',
      },
      {
        label: 'InternalError (500 masked)',
        buildError: () =>
          new InternalError('Encryption key secret=kms_internal_01 failed'),
        expectedStatus: 500,
        expectedTrpcCode: 'INTERNAL_SERVER_ERROR',
        expectedAppCode: 'INTERNAL_ERROR',
        secretSubstringToNeverLeak: 'kms_internal_01',
      },
      {
        label: 'UpstreamError (502 masked)',
        buildError: () =>
          new UpstreamError('http://internal-billing:8080?key=secret999 502'),
        expectedStatus: 502,
        expectedTrpcCode: 'BAD_GATEWAY',
        expectedAppCode: 'UPSTREAM_ERROR',
        secretSubstringToNeverLeak: 'secret999',
      },
      {
        label: 'ServiceUnavailableError (503 + Retry-After + masked)',
        buildError: () =>
          new ServiceUnavailableError('Primary DB cluster node-3 down', {
            retryAfterSeconds: 15,
          }),
        expectedStatus: 503,
        expectedTrpcCode: 'SERVICE_UNAVAILABLE',
        expectedAppCode: 'SERVICE_UNAVAILABLE',
        expectedRetryAfter: '15',
        secretSubstringToNeverLeak: 'node-3',
      },
      {
        label: 'ServiceUnavailableError (503 explicit expose: true parity)',
        buildError: () =>
          new ServiceUnavailableError('Scheduled maintenance until 03:00 UTC', {
            expose: true,
            retryAfterSeconds: 60,
          }),
        expectedStatus: 503,
        expectedTrpcCode: 'SERVICE_UNAVAILABLE',
        expectedAppCode: 'SERVICE_UNAVAILABLE',
        expectedExposedMessage: 'Scheduled maintenance until 03:00 UTC',
        expectedRetryAfter: '60',
      },
      {
        label: 'TimeoutError (504 masked)',
        buildError: () =>
          new TimeoutError('RPC to internal-search.corp timed out'),
        expectedStatus: 504,
        expectedTrpcCode: 'GATEWAY_TIMEOUT',
        expectedAppCode: 'TIMEOUT',
        secretSubstringToNeverLeak: 'internal-search.corp',
      },
      {
        label: 'NestJS ForbiddenException (403 parity)',
        buildError: () =>
          new ForbiddenException('NestJS policy guard rejected caller'),
        expectedStatus: 403,
        expectedTrpcCode: 'FORBIDDEN',
        expectedAppCode: 'FORBIDDEN',
        expectedExposedMessage: 'NestJS policy guard rejected caller',
      },
      {
        label: 'NestJS UnauthorizedException (401 parity)',
        buildError: () => new UnauthorizedException('JWT signature invalid'),
        expectedStatus: 401,
        expectedTrpcCode: 'UNAUTHORIZED',
        expectedAppCode: 'UNAUTHORIZED',
        expectedExposedMessage: 'JWT signature invalid',
      },
      {
        label:
          'NestJS ValidationPipe BadRequestException string[] (400 parity)',
        buildError: () =>
          new BadRequestException([
            'title should not be empty',
            'limit must not be greater than 100',
          ]),
        expectedStatus: 400,
        expectedTrpcCode: 'BAD_REQUEST',
        expectedAppCode: 'VALIDATION_FAILED',
        expectedValidationIssueCount: 2,
      },
      {
        label: 'NestJS InternalServerErrorException (500 masked parity)',
        buildError: () =>
          new InternalServerErrorException(
            'Stack trace with secret=super_private_token',
          ),
        expectedStatus: 500,
        expectedTrpcCode: 'INTERNAL_SERVER_ERROR',
        expectedAppCode: 'INTERNAL_ERROR',
        secretSubstringToNeverLeak: 'super_private_token',
      },
    ];

    for (const testCase of parityMatrix) {
      await withStubbedMethod(
        ctx.taskUseCase,
        'list',
        () => {
          throw testCase.buildError();
        },
        async () => {
          trpcHeaderCapture.retryAfter = null;

          const restRes = await request(ctx.httpServer)
            .get('/api/tasks')
            .set('x-request-id', 'req-parity-99');
          const problem = expectProblemDetails<
            ProblemDetails & Partial<ValidationProblemDetails>
          >(restRes, testCase.expectedStatus, {
            code: testCase.expectedAppCode,
            requestId: 'req-parity-99',
          });

          if (testCase.expectedExposedMessage !== undefined) {
            expect(problem.detail).toBe(testCase.expectedExposedMessage);
          } else if (testCase.expectedStatus >= 500) {
            expect(problem.detail).toBeUndefined();
          }
          if (testCase.expectedRetryAfter !== undefined) {
            expect(restRes.headers['retry-after']).toBe(
              testCase.expectedRetryAfter,
            );
          }
          if (testCase.expectedValidationIssueCount !== undefined) {
            expect(problem.errors).toHaveLength(
              testCase.expectedValidationIssueCount,
            );
          }
          if (testCase.secretSubstringToNeverLeak !== undefined) {
            expect(JSON.stringify(restRes.body)).not.toContain(
              testCase.secretSubstringToNeverLeak,
            );
          }

          try {
            await trpcClient.tasks.list.query({});
            throw new Error(`Expected tRPC error for ${testCase.label}`);
          } catch (error) {
            const {clientError, data} = expectTrpcClientError(
              error,
              testCase.expectedTrpcCode,
              testCase.expectedStatus,
            );
            expect(data.appCode).toBe(testCase.expectedAppCode);
            expect(data.requestId).toBe('req-parity-99');

            if (testCase.expectedExposedMessage !== undefined) {
              expect(clientError.message).toBe(testCase.expectedExposedMessage);
            }
            if (testCase.expectedRetryAfter !== undefined) {
              expect(trpcHeaderCapture.retryAfter).toBe(
                testCase.expectedRetryAfter,
              );
            }
            if (testCase.expectedValidationIssueCount !== undefined) {
              expect(data.errors).toHaveLength(
                testCase.expectedValidationIssueCount,
              );
            }
            if (testCase.secretSubstringToNeverLeak !== undefined) {
              expect(clientError.message).not.toContain(
                testCase.secretSubstringToNeverLeak,
              );
              expect(JSON.stringify(data)).not.toContain(
                testCase.secretSubstringToNeverLeak,
              );
            }
          }
        },
      );
    }
  });

  it('isolates /api (RFC 9457), /trpc (JSON-RPC), /docs (OpenAPI), and /livez,/readyz,/startupz (Terminus) route namespaces on the shared Express instance', async () => {
    await request(ctx.httpServer).get('/livez').expect(200);
    await request(ctx.httpServer).get('/startupz').expect(200);

    ctx.taskUseCase.setStorageHealthy(false);
    const degradedReady = await request(ctx.httpServer)
      .get('/readyz')
      .expect(503);
    expect(degradedReady.headers['content-type']).not.toContain(
      PROBLEM_JSON_CONTENT_TYPE,
    );
    expect(degradedReady.body).toMatchObject({status: 'error'});
    ctx.taskUseCase.setStorageHealthy(true);

    const unknownRestRes = await request(ctx.httpServer).get(
      '/api/unknown-resource',
    );
    expectProblemDetails(unknownRestRes, 404, {
      type: 'about:blank',
      title: 'Not Found',
      instance: '/api/unknown-resource',
      code: 'NOT_FOUND',
    });

    const unknownTrpcRes = await request(ctx.httpServer)
      .get('/trpc/nonexistent.procedure')
      .expect(404);
    expect(unknownTrpcRes.headers['content-type']).toContain(
      'application/json',
    );
    expect(unknownTrpcRes.headers['content-type']).not.toContain(
      PROBLEM_JSON_CONTENT_TYPE,
    );
    const unknownTrpcBody = unknownTrpcRes.body as {
      error?: {data?: {code?: string; appCode?: string; requestId?: string}};
    };
    expect(unknownTrpcBody.error?.data?.code).toBe('NOT_FOUND');
    expect(unknownTrpcBody.error?.data?.appCode).toBe('RESOURCE_NOT_FOUND');
    expect(unknownTrpcBody.error?.data?.requestId).toMatch(UUID_V4_PATTERN);

    const docsJsonRes = await request(ctx.httpServer)
      .get('/docs-json')
      .expect(200);
    const paths = Object.keys(
      (docsJsonRes.body as {paths: Record<string, unknown>}).paths,
    );
    expect(paths.length).toBeGreaterThan(0);
    expect(paths.every(path => path.startsWith('/api/'))).toBe(true);
  });
});
