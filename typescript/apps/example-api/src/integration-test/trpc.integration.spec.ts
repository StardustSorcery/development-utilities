import {Test} from '@nestjs/testing';
import {InternalError} from '@stardustsorcery/lib-common';
import request from 'supertest';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {AppModule} from '../app.module.js';
import type {TaskDto} from '../presentation/schemas/task.schemas.js';
import {appContractRouter} from '../presentation/trpc/trpc.contract.js';
import {
  MISSING_TASK_ID,
  SEEDED_TASK_ID,
  UUID_V4_PATTERN,
  createExampleApiTestContext,
  expectTrpcClientError,
  withStubbedMethod,
  type ExampleApiTestContext,
} from './test-harness.js';

describe('tRPC integration (@stardustsorcery/lib-trpc & nestjs-lib-appcore-trpc)', () => {
  let ctx: ExampleApiTestContext;

  beforeEach(async () => {
    ctx = await createExampleApiTestContext();
  });

  afterEach(async () => {
    await ctx.close();
  });

  describe('Stub contract router (stubQuery / stubMutation & middleware contract)', () => {
    it('throws NOT_IMPLEMENTED on every stub procedure before handler injection while still enforcing authRequired middleware', async () => {
      const authenticatedStubCaller = appContractRouter.createCaller({
        requestId: 'stub-req-1',
        actorId: 'stub-actor',
        role: 'member',
      });

      for (const invoke of [
        () => authenticatedStubCaller.ping(),
        () => authenticatedStubCaller.meta.whoami(),
        () => authenticatedStubCaller.tasks.list({}),
        () => authenticatedStubCaller.tasks.getById({id: SEEDED_TASK_ID}),
        () => authenticatedStubCaller.tasks.create({title: 'Stub'}),
        () =>
          authenticatedStubCaller.tasks.update({
            id: SEEDED_TASK_ID,
            patch: {status: 'done'},
          }),
        () => authenticatedStubCaller.tasks.remove({id: SEEDED_TASK_ID}),
      ]) {
        await expect(invoke()).rejects.toMatchObject({code: 'NOT_IMPLEMENTED'});
      }

      const anonymousStubCaller = appContractRouter.createCaller({
        requestId: 'stub-req-anon',
        actorId: undefined,
        role: 'anonymous',
      });
      await expect(
        anonymousStubCaller.tasks.create({title: 'Blocked before stub'}),
      ).rejects.toMatchObject({code: 'UNAUTHORIZED'});
    });
  });

  describe('TrpcModule.forRoot HTTP batch transport, RequestContextService correlation, bindHandlerMethod, and shared defaulted schemas', () => {
    it('executes batched queries over httpBatchLink, binds split class methods safely, and populates requestId from RequestContextService', async () => {
      const headerCapture: {requestId: string | null} = {requestId: null};
      const anonClient = ctx.createTrpcClient({
        onResponseHeaders: headers => {
          headerCapture.requestId = headers.get('x-request-id');
        },
      });
      const [pingResult, whoamiAnon, listResult] = await Promise.all([
        anonClient.ping.query(),
        anonClient.meta.whoami.query(),
        anonClient.tasks.list.query({limit: 1, offset: 0}),
      ]);

      expect(pingResult.ok).toBe(true);
      expect(whoamiAnon.actorId).toBeNull();
      expect(whoamiAnon.role).toBe('anonymous');
      expect(whoamiAnon.requestId).toMatch(UUID_V4_PATTERN);
      expect(headerCapture.requestId).toBe(whoamiAnon.requestId);
      expect(listResult.total).toBe(2);
      expect(listResult.items).toHaveLength(1);

      const memberClient = ctx.createTrpcClient({
        'x-request-id': 'req-integration-42',
        'x-actor-id': '  user-alice  ',
      });
      await expect(memberClient.meta.whoami.query()).resolves.toEqual({
        requestId: 'req-integration-42',
        actorId: 'user-alice',
        role: 'member',
      });
    });

    it('rejects unauthenticated protected mutations with UNAUTHORIZED and applies shared schema defaults (status="todo", limit=20) on authenticated calls', async () => {
      const anonClient = ctx.createTrpcClient({
        'x-request-id': 'req-trpc-unauth-1',
      });

      try {
        await anonClient.tasks.create.mutate({title: 'Unauthorized task'});
        throw new Error('Expected UNAUTHORIZED TRPCClientError');
      } catch (error) {
        const {clientError, data} = expectTrpcClientError(
          error,
          'UNAUTHORIZED',
          401,
        );
        expect(clientError.message).toBe(
          'Header x-actor-id is required for this procedure',
        );
        expect(data.appCode).toBe('UNAUTHORIZED');
        expect(data.requestId).toBe('req-trpc-unauth-1');
      }

      const listAfterReject = await anonClient.tasks.list.query({});
      expect(listAfterReject.total).toBe(2);

      const memberClient = ctx.createTrpcClient({
        'x-actor-id': 'actor-bob',
        'x-request-id': 'req-trpc-create-bob',
      });
      const created = await memberClient.tasks.create.mutate({
        title: '  Authenticated tRPC task  ',
        description: 'Created over httpBatchLink',
      });

      expect(created.title).toBe('Authenticated tRPC task');
      expect(created.status).toBe('todo');
      expect(ctx.taskUseCase.inspectRecord(created.id)).toMatchObject({
        internalRevision: 1,
        internalLastActor: 'actor-bob',
        internalLastRequestId: 'req-trpc-create-bob',
      });
    });
  });

  describe('Input/output Zod validation, 5xx secret masking, structured validation issues, and automatic BaseError translation', () => {
    it('strips internal fields on output and masks 500 output schema violations without leaking corrupted DTO contents', async () => {
      const client = ctx.createTrpcClient({
        'x-actor-id': 'actor-carol',
        'x-request-id': 'req-trpc-out-500',
      });

      const pingPayload = (await client.ping.query()) as Record<
        string,
        unknown
      >;
      expect('internalRuntimeTag' in pingPayload).toBe(false);

      const created = (await client.tasks.create.mutate({
        title: 'Check output stripping',
      })) as Record<string, unknown>;
      expect('internalRevision' in created).toBe(false);
      expect('internalLastActor' in created).toBe(false);
      expect('internalLastRequestId' in created).toBe(false);

      const seedTask = ctx.taskUseCase.findById(SEEDED_TASK_ID);
      await withStubbedMethod(
        ctx.taskUseCase,
        'findById',
        () =>
          ({
            ...seedTask,
            id: 'corrupted-id',
            internalSecretKey: 'do-not-leak-me',
          }) as TaskDto,
        async () => {
          try {
            await client.tasks.getById.query({id: SEEDED_TASK_ID});
            throw new Error('Expected INTERNAL_SERVER_ERROR');
          } catch (error) {
            const {clientError, data} = expectTrpcClientError(
              error,
              'INTERNAL_SERVER_ERROR',
              500,
            );
            expect(clientError.message).toBe('Internal server error');
            expect(data.appCode).toBe('INTERNAL_ERROR');
            expect(data.requestId).toBe('req-trpc-out-500');
            expect(data.errors).toBeUndefined();
            expect(JSON.stringify(data)).not.toContain('do-not-leak-me');
          }
        },
      );

      expect(ctx.trpcErrors).toContainEqual(
        expect.objectContaining({
          path: 'tasks.getById',
          code: 'INTERNAL_SERVER_ERROR',
          isDomainError: false,
        }),
      );
    });

    it('rejects invalid procedure inputs with BAD_REQUEST (400), clean message, structured data.errors, and zero Zod AST codes', async () => {
      const client = ctx.createTrpcClient({
        'x-actor-id': 'actor-dave',
        'x-request-id': 'req-trpc-val-dave',
      });

      try {
        await client.tasks.getById.query({id: 'not-a-uuid'});
        throw new Error('Expected BAD_REQUEST');
      } catch (error) {
        const {clientError, data} = expectTrpcClientError(
          error,
          'BAD_REQUEST',
          400,
        );
        expect(clientError.message).toBe('Input validation failed');
        expect(data.appCode).toBe('VALIDATION_FAILED');
        expect(data.requestId).toBe('req-trpc-val-dave');
        expect(data.errors).toHaveLength(1);
        expect(data.errors?.[0]?.path).toBe('id');
        expect(typeof data.errors?.[0]?.message).toBe('string');
        for (const issue of data.errors ?? []) {
          expect('code' in issue).toBe(false);
        }
      }

      try {
        await client.tasks.create.mutate({title: '   '});
        throw new Error('Expected BAD_REQUEST');
      } catch (error) {
        const {data} = expectTrpcClientError(error, 'BAD_REQUEST', 400);
        expect(data.errors?.map(issue => issue.path)).toContain('title');
      }

      try {
        await client.tasks.update.mutate({id: SEEDED_TASK_ID, patch: {}});
        throw new Error('Expected BAD_REQUEST');
      } catch (error) {
        const {clientError, data} = expectTrpcClientError(
          error,
          'BAD_REQUEST',
          400,
        );
        expect(clientError.message).toBe('Input validation failed');
        expect(data.errors).toEqual([
          {
            path: 'patch',
            message: 'At least one field must be provided for update',
          },
        ]);
      }

      expect(
        ctx.trpcErrors
          .filter(entry => entry.code === 'BAD_REQUEST')
          .map(entry => entry.path),
      ).toEqual(['tasks.getById', 'tasks.create', 'tasks.update']);
    });

    it('automatically translates CRUD BaseErrors and masks 500 secrets on wire while preserving unredacted onError telemetry', async () => {
      const client = ctx.createTrpcClient({
        'x-actor-id': 'actor-erin',
        'x-request-id': 'req-trpc-domain-erin',
      });

      const created = await client.tasks.create.mutate({
        title: 'tRPC CRUD lifecycle',
      });
      const updated = await client.tasks.update.mutate({
        id: created.id,
        patch: {status: 'done', description: 'Verified via tRPC'},
      });
      expect(updated.status).toBe('done');
      expect(updated.description).toBe('Verified via tRPC');

      try {
        await client.tasks.create.mutate({title: 'TRPC CRUD LIFECYCLE'});
        throw new Error('Expected CONFLICT');
      } catch (error) {
        const {clientError, data} = expectTrpcClientError(
          error,
          'CONFLICT',
          409,
        );
        expect(clientError.message).toBe(
          "A task with title 'TRPC CRUD LIFECYCLE' already exists",
        );
        expect(data.appCode).toBe('DUPLICATE_TASK_TITLE');
        expect(data.retryable).toBe(false);
        expect(data.requestId).toBe('req-trpc-domain-erin');
      }

      await expect(
        client.tasks.remove.mutate({id: created.id}),
      ).resolves.toEqual({deletedId: created.id});

      for (const action of [
        () => client.tasks.getById.query({id: MISSING_TASK_ID}),
        () =>
          client.tasks.update.mutate({
            id: MISSING_TASK_ID,
            patch: {status: 'done'},
          }),
        () => client.tasks.remove.mutate({id: MISSING_TASK_ID}),
      ]) {
        try {
          await action();
          throw new Error('Expected NOT_FOUND');
        } catch (error) {
          const {data} = expectTrpcClientError(error, 'NOT_FOUND', 404);
          expect(data.appCode).toBe('RESOURCE_NOT_FOUND');
        }
      }

      await withStubbedMethod(
        ctx.taskUseCase,
        'list',
        () => {
          throw new InternalError('KMS master key arn:aws:kms:secret failed');
        },
        async () => {
          try {
            await client.tasks.list.query({});
            throw new Error('Expected INTERNAL_SERVER_ERROR');
          } catch (error) {
            const {clientError, data} = expectTrpcClientError(
              error,
              'INTERNAL_SERVER_ERROR',
              500,
            );
            expect(clientError.message).toBe('Internal server error');
            expect(clientError.message).not.toContain('arn:aws:kms:secret');
            expect(data.appCode).toBe('INTERNAL_ERROR');
            expect(data.retryable).toBe(false);
          }
        },
      );

      expect(ctx.trpcErrors).toContainEqual({
        path: 'tasks.create',
        code: 'CONFLICT',
        message: "A task with title 'TRPC CRUD LIFECYCLE' already exists",
        isDomainError: true,
        causeName: 'DuplicateTaskTitleError',
        domainCode: 'DUPLICATE_TASK_TITLE',
        retryable: false,
      });
      expect(ctx.trpcErrors).toContainEqual({
        path: 'tasks.getById',
        code: 'NOT_FOUND',
        message: `Task '${MISSING_TASK_ID}' was not found`,
        isDomainError: true,
        causeName: 'ResourceNotFoundError',
        domainCode: 'RESOURCE_NOT_FOUND',
        retryable: false,
      });
      expect(ctx.trpcErrors).toContainEqual({
        path: 'tasks.list',
        code: 'INTERNAL_SERVER_ERROR',
        message: 'KMS master key arn:aws:kms:secret failed',
        isDomainError: true,
        causeName: 'InternalError',
        domainCode: 'INTERNAL_ERROR',
        retryable: false,
      });
    });

    it('returns a tRPC PARSE_ERROR (-32700) JSON envelope on malformed JSON POST /trpc/* without falling into REST ProblemDetailsExceptionFilter', async () => {
      const malformedTrpcRes = await request(ctx.httpServer)
        .post('/trpc/tasks.create')
        .set('Content-Type', 'application/json')
        .set('x-request-id', 'req-malformed-trpc-1')
        .send('{"broken": ')
        .expect(400);

      expect(malformedTrpcRes.headers['content-type']).toContain(
        'application/json',
      );
      expect(malformedTrpcRes.headers['content-type']).not.toContain(
        'application/problem+json',
      );
      expect(malformedTrpcRes.headers['x-request-id']).toBe(
        'req-malformed-trpc-1',
      );
      expect(malformedTrpcRes.body).toMatchObject({
        error: {
          code: -32700,
          message: 'Invalid JSON payload',
          data: {
            code: 'PARSE_ERROR',
            httpStatus: 400,
            appCode: 'PARSE_ERROR',
            requestId: 'req-malformed-trpc-1',
            retryable: false,
          },
        },
      });
    });

    it('initializes AppModule cleanly as a standalone ApplicationContext without an HTTP server', async () => {
      const moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      await expect(moduleRef.init()).resolves.toBeDefined();
      await expect(moduleRef.close()).resolves.toBeUndefined();
    });
  });
});
