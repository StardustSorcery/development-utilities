import {Injectable, Module} from '@nestjs/common';
import {Test} from '@nestjs/testing';
import {BaseError} from '@stardustsorcery/lib-common';
import {
  notImplemented,
  type InferRouterHandlers,
} from '@stardustsorcery/lib-trpc';
import {TrpcModule} from '@stardustsorcery/nestjs-lib-appcore-trpc';
import {
  createTRPCClient,
  httpBatchLink,
  routerType,
  TRPCClientError,
} from '@trpc/client';
import {initTRPC, TRPCError} from '@trpc/server';
import type {Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {z} from 'zod';
import {AppModule} from '../app.module.js';
import {
  appContractRouter,
  type AppContractRouter,
} from '../presentation/trpc/trpc.contract.js';
import {
  createExampleApiTestContext,
  type ExampleApiTestContext,
} from './test-harness.js';

class RetryableUpstreamError extends BaseError {
  override readonly name = 'RetryableUpstreamError';

  constructor(message: string) {
    super(message, {retryable: true});
  }
}

function expectTrpcClientError(
  error: unknown,
  expectedCode: string,
  expectedHttpStatus: number,
): TRPCClientError<AppContractRouter> {
  expect(error).toBeInstanceOf(TRPCClientError);
  const clientError = error as TRPCClientError<AppContractRouter>;
  expect(clientError.data?.code).toBe(expectedCode);
  expect(clientError.data?.httpStatus).toBe(expectedHttpStatus);
  return clientError;
}

describe('tRPC integration (@stardustsorcery/lib-trpc & nestjs-lib-appcore-trpc)', () => {
  let ctx: ExampleApiTestContext;

  beforeEach(async () => {
    ctx = await createExampleApiTestContext();
  });

  afterEach(async () => {
    await ctx.close();
  });

  describe('Stub contract router (notImplemented & middleware contract)', () => {
    it('throws NOT_IMPLEMENTED on every stub procedure when invoked directly before handler injection', async () => {
      const authenticatedStubCaller = appContractRouter.createCaller({
        requestId: 'stub-req-1',
        actorId: 'stub-actor',
        role: 'member',
      });

      const sampleId = '11111111-1111-4111-8111-111111111111';

      await expect(authenticatedStubCaller.ping()).rejects.toMatchObject({
        code: 'NOT_IMPLEMENTED',
      });
      await expect(authenticatedStubCaller.meta.whoami()).rejects.toMatchObject(
        {code: 'NOT_IMPLEMENTED'},
      );
      await expect(
        authenticatedStubCaller.tasks.list({}),
      ).rejects.toMatchObject({
        code: 'NOT_IMPLEMENTED',
      });
      await expect(
        authenticatedStubCaller.tasks.getById({id: sampleId}),
      ).rejects.toMatchObject({
        code: 'NOT_IMPLEMENTED',
      });
      await expect(
        authenticatedStubCaller.tasks.create({title: 'Stub'}),
      ).rejects.toMatchObject({
        code: 'NOT_IMPLEMENTED',
      });
      await expect(
        authenticatedStubCaller.tasks.update({
          id: sampleId,
          patch: {status: 'done'},
        }),
      ).rejects.toMatchObject({
        code: 'NOT_IMPLEMENTED',
      });
      await expect(
        authenticatedStubCaller.tasks.remove({id: sampleId}),
      ).rejects.toMatchObject({
        code: 'NOT_IMPLEMENTED',
      });
    });

    it('enforces authRequired procedure meta & middleware even on the unimplemented stub contract', async () => {
      const anonymousStubCaller = appContractRouter.createCaller({
        requestId: 'stub-req-anon',
        actorId: undefined,
        role: 'anonymous',
      });

      await expect(
        anonymousStubCaller.tasks.create({title: 'Blocked before stub'}),
      ).rejects.toEqual(
        expect.objectContaining({
          code: 'UNAUTHORIZED',
        }),
      );
    });
  });

  describe('HTTP batch transport, TrpcContextFactory DI, and meta/middleware preservation', () => {
    it('executes batched queries over httpBatchLink and populates context from TrpcContextFactory', async () => {
      const anonClient = ctx.createTrpcClient();
      const [pingResult, whoamiAnon, listResult] = await Promise.all([
        anonClient.ping.query(),
        anonClient.meta.whoami.query(),
        anonClient.tasks.list.query({limit: 1, offset: 0}),
      ]);

      expect(pingResult.ok).toBe(true);
      expect(whoamiAnon.actorId).toBeNull();
      expect(whoamiAnon.role).toBe('anonymous');
      expect(whoamiAnon.requestId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );
      expect(listResult.total).toBe(2);
      expect(listResult.items).toHaveLength(1);

      const memberClient = ctx.createTrpcClient({
        'x-request-id': 'req-integration-42',
        'x-actor-id': '  user-alice  ',
      });
      const whoamiMember = await memberClient.meta.whoami.query();
      expect(whoamiMember).toEqual({
        requestId: 'req-integration-42',
        actorId: 'user-alice',
        role: 'member',
      });
    });

    it('rejects unauthenticated protected mutations with UNAUTHORIZED and allows authenticated callers', async () => {
      const anonClient = ctx.createTrpcClient();

      try {
        await anonClient.tasks.create.mutate({title: 'Unauthorized task'});
        throw new Error('Expected UNAUTHORIZED TRPCClientError');
      } catch (error) {
        const clientError = expectTrpcClientError(error, 'UNAUTHORIZED', 401);
        expect(clientError.message).toBe(
          'Header x-actor-id is required for this procedure',
        );
      }

      // Verify task count was not mutated
      const listAfterReject = await anonClient.tasks.list.query({});
      expect(listAfterReject.total).toBe(2);

      // Authenticated mutation succeeds and records actorId in UseCase
      const memberClient = ctx.createTrpcClient({'x-actor-id': 'actor-bob'});
      const created = await memberClient.tasks.create.mutate({
        title: '  Authenticated tRPC task  ',
        description: 'Created over httpBatchLink',
      });

      expect(created.title).toBe('Authenticated tRPC task');
      expect(created.status).toBe('todo');
      expect(ctx.taskUseCase.inspectRecord(created.id)).toMatchObject({
        internalRevision: 1,
        internalLastActor: 'actor-bob',
      });
    });
  });

  describe('Input/output Zod validation, unknown field stripping, and error telemetry', () => {
    it('strips internal fields on output and fails closed with INTERNAL_SERVER_ERROR on output schema violations', async () => {
      const client = ctx.createTrpcClient({'x-actor-id': 'actor-carol'});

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

      // Corrupt UseCase return value at runtime -> .output(taskSchema) rejects with INTERNAL_SERVER_ERROR
      const targetId = '11111111-1111-4111-8111-111111111111';
      const originalFindById = ctx.taskUseCase.findById.bind(ctx.taskUseCase);
      ctx.taskUseCase.findById = () => ({
        ...originalFindById(targetId),
        id: 'corrupted-id',
      });

      try {
        await client.tasks.getById.query({id: targetId});
        throw new Error('Expected INTERNAL_SERVER_ERROR');
      } catch (error) {
        expectTrpcClientError(error, 'INTERNAL_SERVER_ERROR', 500);
      } finally {
        ctx.taskUseCase.findById = originalFindById;
      }

      expect(ctx.trpcErrorRecorder.getEntries()).toContainEqual(
        expect.objectContaining({
          path: 'tasks.getById',
          code: 'INTERNAL_SERVER_ERROR',
          isDomainError: false,
        }),
      );
    });

    it('rejects invalid procedure inputs with BAD_REQUEST (400) and records validation errors via onError', async () => {
      const client = ctx.createTrpcClient({'x-actor-id': 'actor-dave'});

      try {
        await client.tasks.getById.query({id: 'not-a-uuid'});
        throw new Error('Expected BAD_REQUEST');
      } catch (error) {
        expectTrpcClientError(error, 'BAD_REQUEST', 400);
      }

      try {
        await client.tasks.create.mutate({title: '   '});
        throw new Error('Expected BAD_REQUEST');
      } catch (error) {
        expectTrpcClientError(error, 'BAD_REQUEST', 400);
      }

      try {
        await client.tasks.update.mutate({
          id: '11111111-1111-4111-8111-111111111111',
          patch: {},
        });
        throw new Error('Expected BAD_REQUEST');
      } catch (error) {
        const clientError = expectTrpcClientError(error, 'BAD_REQUEST', 400);
        expect(clientError.message).toContain(
          'At least one field must be provided for update',
        );
      }

      const paths = ctx.trpcErrorRecorder
        .getEntries()
        .filter(entry => entry.code === 'BAD_REQUEST')
        .map(entry => entry.path);
      expect(paths).toEqual(['tasks.getById', 'tasks.create', 'tasks.update']);
    });

    it('wraps UseCase BaseErrors into NOT_FOUND / CONFLICT, fails closed on unwrapped errors, and records BaseError metadata', async () => {
      const client = ctx.createTrpcClient({'x-actor-id': 'actor-erin'});
      const missingId = '00000000-0000-4000-8000-000000000000';

      // Create -> Update -> Remove happy path
      const created = await client.tasks.create.mutate({
        title: 'tRPC CRUD lifecycle',
      });
      const updated = await client.tasks.update.mutate({
        id: created.id,
        patch: {status: 'done', description: 'Verified via tRPC'},
      });
      expect(updated.status).toBe('done');
      expect(updated.description).toBe('Verified via tRPC');

      // Duplicate title -> CONFLICT (409)
      try {
        await client.tasks.create.mutate({title: 'TRPC CRUD LIFECYCLE'});
        throw new Error('Expected CONFLICT');
      } catch (error) {
        const clientError = expectTrpcClientError(error, 'CONFLICT', 409);
        expect(clientError.message).toBe(
          "A task with title 'TRPC CRUD LIFECYCLE' already exists",
        );
      }

      // Remove task -> {deletedId}
      await expect(
        client.tasks.remove.mutate({id: created.id}),
      ).resolves.toEqual({
        deletedId: created.id,
      });

      // Missing task on getById, update, remove -> NOT_FOUND (404)
      for (const action of [
        () => client.tasks.getById.query({id: missingId}),
        () =>
          client.tasks.update.mutate({id: missingId, patch: {status: 'done'}}),
        () => client.tasks.remove.mutate({id: missingId}),
      ]) {
        try {
          await action();
          throw new Error('Expected NOT_FOUND');
        } catch (error) {
          expectTrpcClientError(error, 'NOT_FOUND', 404);
        }
      }

      // Unwrapped retryable BaseError -> fail-closed INTERNAL_SERVER_ERROR (500) + recorded with retryable: true
      const originalList = ctx.taskUseCase.list.bind(ctx.taskUseCase);
      ctx.taskUseCase.list = () => {
        throw new RetryableUpstreamError(
          'Read replica temporarily unavailable',
        );
      };

      try {
        await client.tasks.list.query({});
        throw new Error('Expected INTERNAL_SERVER_ERROR');
      } catch (error) {
        expectTrpcClientError(error, 'INTERNAL_SERVER_ERROR', 500);
      } finally {
        ctx.taskUseCase.list = originalList;
      }

      const entries = ctx.trpcErrorRecorder.getEntries();
      expect(entries).toContainEqual({
        path: 'tasks.create',
        code: 'CONFLICT',
        message: "A task with title 'TRPC CRUD LIFECYCLE' already exists",
        isDomainError: true,
        causeName: 'DuplicateTaskTitleError',
        retryable: false,
      });
      expect(entries).toContainEqual({
        path: 'tasks.getById',
        code: 'NOT_FOUND',
        message: `Task '${missingId}' was not found`,
        isDomainError: true,
        causeName: 'ResourceNotFoundError',
        retryable: false,
      });
      expect(entries).toContainEqual({
        path: 'tasks.list',
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Read replica temporarily unavailable',
        isDomainError: true,
        causeName: 'RetryableUpstreamError',
        retryable: true,
      });

      expect(TRPCError).toBeDefined();
    });
  });

  describe('TrpcModule.register synchronous mode and standalone ApplicationContext', () => {
    it('supports TrpcModule.register with custom mount path normalization and a single @Injectable() handler class', async () => {
      interface MiniContext {
        readonly source: string;
      }

      const miniT = initTRPC
        .context<MiniContext>()
        .create({allowOutsideOfServer: true});
      const miniContract = miniT.router({
        echo: miniT.procedure
          .input(z.object({message: z.string().min(1)}))
          .output(z.object({echoed: z.string(), source: z.string()}))
          .query(notImplemented),
      });

      @Injectable()
      class MiniHandler implements InferRouterHandlers<typeof miniContract> {
        private readonly prefix = 'sync';

        echo({
          input,
          ctx: reqCtx,
        }: {
          input: {message: string};
          ctx: MiniContext;
        }) {
          return {
            echoed: `${this.prefix}:${input.message}`,
            source: reqCtx.source,
          };
        }
      }

      @Module({
        imports: [
          TrpcModule.register({
            path: '  rpc/v1/  ',
            router: miniContract,
            createContext: ({req}) => ({
              source: String(req.headers['x-source'] ?? 'default'),
            }),
            handlers: MiniHandler,
          }),
        ],
        providers: [MiniHandler],
      })
      class SyncTrpcAppModule {}

      const moduleRef = await Test.createTestingModule({
        imports: [SyncTrpcAppModule],
      }).compile();
      const syncApp = moduleRef.createNestApplication();
      await syncApp.listen(0, '127.0.0.1');
      const {port} = (
        syncApp.getHttpServer() as Server
      ).address() as AddressInfo;

      try {
        const syncClient = createTRPCClient({
          router: routerType<typeof miniContract>(),
          links: [
            httpBatchLink({
              url: `http://127.0.0.1:${port}/rpc/v1`,
              headers: () => ({'x-source': 'sync-client'}),
            }),
          ],
        });

        await expect(
          syncClient.echo.query({message: 'hello'}),
        ).resolves.toEqual({
          echoed: 'sync:hello',
          source: 'sync-client',
        });
      } finally {
        await syncApp.close();
      }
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
