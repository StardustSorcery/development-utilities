import {TRPCClientError} from '@trpc/client';
import request from 'supertest';
import type {
  TaskDto,
  TaskListDto,
} from '../presentation/schemas/task.schemas.js';
import type {AppContractRouter} from '../presentation/trpc/trpc.contract.js';
import {
  createExampleApiTestContext,
  type ExampleApiTestContext,
} from './test-harness.js';

describe('Cross-protocol integration (REST /api + tRPC /trpc + Swagger /docs + k8s /livez,/readyz)', () => {
  let ctx: ExampleApiTestContext;

  beforeEach(async () => {
    ctx = await createExampleApiTestContext();
  });

  afterEach(async () => {
    await ctx.close();
  });

  it('shares the same singleton TaskUseCase state seamlessly across tRPC and REST operations', async () => {
    const trpcClient = ctx.createTrpcClient({'x-actor-id': 'cross-user'});

    // 1. Create via tRPC -> read and filter via REST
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

    // 2. Update via REST -> read updated state via tRPC
    const patchRestRes = await request(ctx.httpServer)
      .patch(`/api/tasks/${createdViaTrpc.id}`)
      .send({status: 'in_progress', title: 'Unify REST and tRPC layers'})
      .expect(200);
    const patchedViaRest = patchRestRes.body as TaskDto;

    const fetchedViaTrpc = await trpcClient.tasks.getById.query({
      id: createdViaTrpc.id,
    });
    expect(fetchedViaTrpc).toEqual(patchedViaRest);

    // 3. Delete via tRPC -> confirm 404 on REST
    await expect(
      trpcClient.tasks.remove.mutate({id: createdViaTrpc.id}),
    ).resolves.toEqual({deletedId: createdViaTrpc.id});

    await request(ctx.httpServer)
      .get(`/api/tasks/${createdViaTrpc.id}`)
      .expect(404);
  });

  it('enforces identical domain invariants and error semantics regardless of entry protocol', async () => {
    const trpcClient = ctx.createTrpcClient({'x-actor-id': 'parity-user'});

    // Create via REST
    const restCreateRes = await request(ctx.httpServer)
      .post('/api/tasks')
      .send({title: 'Shared Domain Invariant'})
      .expect(201);
    const created = restCreateRes.body as TaskDto;

    // Duplicate title via tRPC -> CONFLICT (409) with identical UseCase error message
    let trpcConflictMessage = '';
    try {
      await trpcClient.tasks.create.mutate({title: 'shared domain invariant'});
    } catch (error) {
      expect(error).toBeInstanceOf(TRPCClientError);
      const clientError = error as TRPCClientError<AppContractRouter>;
      expect(clientError.data?.code).toBe('CONFLICT');
      expect(clientError.data?.httpStatus).toBe(409);
      trpcConflictMessage = clientError.message;
    }

    // Duplicate title via REST -> 409 ConflictException with identical UseCase error message
    const restConflictRes = await request(ctx.httpServer)
      .post('/api/tasks')
      .send({title: 'shared domain invariant'})
      .expect(409);
    const restConflictBody = restConflictRes.body as {message: string};
    expect(restConflictBody.message).toBe(trpcConflictMessage);

    // Delete via REST -> confirm NOT_FOUND on tRPC
    await request(ctx.httpServer)
      .delete(`/api/tasks/${created.id}`)
      .expect(204);

    await expect(
      trpcClient.tasks.getById.query({id: created.id}),
    ).rejects.toMatchObject({
      data: {
        code: 'NOT_FOUND',
        httpStatus: 404,
      },
    });
  });

  it('isolates /api, /trpc, /docs, and /livez,/readyz route namespaces on the shared Express instance', async () => {
    // k8s probes remain accessible at root
    await request(ctx.httpServer).get('/livez').expect(200);
    await request(ctx.httpServer).get('/readyz').expect(200);

    // Unknown REST endpoint -> NestJS JSON 404
    const unknownRestRes = await request(ctx.httpServer)
      .get('/api/unknown-resource')
      .expect(404);
    expect(unknownRestRes.body).toMatchObject({
      statusCode: 404,
    });

    // Unknown tRPC procedure -> tRPC 404 JSON envelope with NOT_FOUND error code
    const unknownTrpcRes = await request(ctx.httpServer)
      .get('/trpc/nonexistent.procedure')
      .expect(404);
    const unknownTrpcBody = unknownTrpcRes.body as {
      error?: {data?: {code?: string}};
    };
    expect(unknownTrpcBody.error?.data?.code).toBe('NOT_FOUND');

    // OpenAPI spec remains accessible and only documents REST /api/* routes (not /trpc or /livez,/readyz)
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
