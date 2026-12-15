import {BaseError} from '@stardustsorcery/lib-common';
import request from 'supertest';
import type {
  TaskDto,
  TaskListDto,
} from '../presentation/schemas/task.schemas.js';
import {
  createExampleApiTestContext,
  type ExampleApiTestContext,
} from './test-harness.js';

interface OpenApiParameter {
  readonly name: string;
  readonly in: string;
  readonly required?: boolean;
  readonly description?: string;
  readonly schema?: Readonly<Record<string, unknown>>;
}

interface OpenApiResponseEntry {
  readonly description?: string;
  readonly content?: Readonly<
    Record<string, {readonly schema?: Readonly<Record<string, unknown>>}>
  >;
}

interface OpenApiOperation {
  readonly summary?: string;
  readonly tags?: readonly string[];
  readonly parameters?: readonly OpenApiParameter[];
  readonly requestBody?: {
    readonly required?: boolean;
    readonly description?: string;
    readonly content?: Readonly<
      Record<string, {readonly schema?: Readonly<Record<string, unknown>>}>
    >;
  };
  readonly responses: Readonly<Record<string, OpenApiResponseEntry>>;
}

interface OpenApiSpecDocument {
  readonly openapi: string;
  readonly info: {
    readonly title: string;
    readonly description?: string;
    readonly version: string;
  };
  readonly tags?: readonly {
    readonly name: string;
    readonly description?: string;
  }[];
  readonly components?: {
    readonly securitySchemes?: Readonly<Record<string, unknown>>;
  };
  readonly paths: Readonly<
    Record<string, Readonly<Record<string, OpenApiOperation>>>
  >;
}

interface ValidationErrorResponse {
  readonly statusCode: number;
  readonly error: string;
  readonly message: string;
  readonly errors: readonly {
    readonly path?: string;
    readonly message: string;
    readonly code?: unknown;
  }[];
}

class TransientStorageError extends BaseError {
  override readonly name = 'TransientStorageError';

  constructor(message: string) {
    super(message, {retryable: true});
  }
}

function hasDollarSchemaKey(node: unknown): boolean {
  if (typeof node !== 'object' || node === null) {
    return false;
  }
  if ('$schema' in node) {
    return true;
  }
  return Object.values(node).some(child => hasDollarSchemaKey(child));
}

describe('REST integration (@stardustsorcery/nestjs-lib-appcore-rest & lib-common)', () => {
  let ctx: ExampleApiTestContext;

  beforeEach(async () => {
    ctx = await createExampleApiTestContext();
  });

  afterEach(async () => {
    await ctx.close();
  });

  describe('Swagger UI and OpenAPI 3.0 generation (setupSwagger & Zod decorators)', () => {
    it('serves Swagger UI at /docs and a valid OpenAPI 3.0 document at /docs-json without $schema keys', async () => {
      const uiRes = await request(ctx.httpServer).get('/docs/').expect(200);
      expect(uiRes.headers['content-type']).toContain('text/html');

      const jsonRes = await request(ctx.httpServer)
        .get('/docs-json')
        .expect(200);
      const spec = jsonRes.body as OpenApiSpecDocument;

      expect(spec.openapi).toMatch(/^3\.0\./);
      expect(spec.info).toMatchObject({
        title: 'Example API',
        description:
          'Reference NestJS REST + tRPC API built on @stardustsorcery packages',
        version: '1.0.0',
      });
      expect(spec.tags).toEqual(
        expect.arrayContaining([expect.objectContaining({name: 'Tasks'})]),
      );
      expect(spec.components?.securitySchemes?.bearer).toBeDefined();
      expect(hasDollarSchemaKey(spec.paths)).toBe(false);
    });

    it('documents @ZodQuery, @ZodParams, @ZodBody, @ZodResponse, and deduplicated 400 responses under /api prefix', async () => {
      const res = await request(ctx.httpServer).get('/docs-json').expect(200);
      const spec = res.body as OpenApiSpecDocument;

      // Both validate: true (/api/tasks) and validate: false (/api/tasks/raw) produce 200 OpenAPI schemas
      expect(spec.paths['/api/tasks/raw']?.get?.responses['200']).toMatchObject(
        {
          description: 'Raw task list (runtime response validation skipped)',
        },
      );

      // GET /api/tasks -> @ZodQuery parameters (defaulted limit/offset marked required: false) + 200 + 400
      const listOp = spec.paths['/api/tasks']?.get;
      expect(listOp?.parameters).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'status',
            in: 'query',
            required: false,
            description: 'Filter tasks by status',
          }),
          expect.objectContaining({
            name: 'search',
            in: 'query',
            required: false,
            description:
              'Case-insensitive keyword filter for title or description',
          }),
          expect.objectContaining({
            name: 'limit',
            in: 'query',
            required: false,
            description: 'Maximum number of tasks to return',
          }),
          expect.objectContaining({
            name: 'offset',
            in: 'query',
            required: false,
            description: 'Number of tasks to skip',
          }),
        ]),
      );
      expect(listOp?.responses['200']).toBeDefined();
      expect(listOp?.responses['400']?.description).toBe('Validation failed');

      // GET /api/tasks/{id} -> @ZodParams + stacked @ZodResponse (200 & 404) + 400
      const getByIdOp = spec.paths['/api/tasks/{id}']?.get;
      expect(getByIdOp?.parameters).toEqual([
        expect.objectContaining({
          name: 'id',
          in: 'path',
          required: true,
          description: 'Task UUID',
        }),
      ]);
      expect(getByIdOp?.responses['200']?.description).toBe('Task found');
      expect(getByIdOp?.responses['404']?.description).toBe('Task not found');
      expect(getByIdOp?.responses['400']?.description).toBe(
        'Validation failed',
      );

      // POST /api/tasks -> @ZodBody description & required + defaulted status optional in OpenAPI + 201 + 409 + 400
      const createOp = spec.paths['/api/tasks']?.post;
      expect(createOp?.requestBody).toMatchObject({
        required: true,
        description: 'Task creation payload',
        content: {
          'application/json': {
            schema: {
              required: ['title'],
              properties: {
                status: {default: 'todo'},
              },
            },
          },
        },
      });
      expect(createOp?.responses['201']?.description).toBe('Task created');
      expect(createOp?.responses['409']?.description).toBe(
        'Duplicate task title',
      );
      expect(createOp?.responses['400']?.description).toBe('Validation failed');

      // PATCH /api/tasks/{id} -> combines @ZodParams + @ZodBody without duplicating 400 description
      const patchOp = spec.paths['/api/tasks/{id}']?.patch;
      expect(patchOp?.requestBody).toMatchObject({
        required: true,
        description: 'Task fields to update',
      });
      expect(patchOp?.responses['400']?.description).toBe('Validation failed');
      expect(patchOp?.responses['404']).toBeDefined();
      expect(patchOp?.responses['409']).toBeDefined();
    });
  });

  describe('Input validation, coercion, defaults, and structured 400 responses', () => {
    it('coerces @ZodQuery pagination parameters and applies status/search filters', async () => {
      await request(ctx.httpServer)
        .post('/api/tasks')
        .send({
          title: '  Configure tRPC router  ',
          description: '  Integrate contract stub with NestJS DI  ',
        })
        .expect(201);

      // Default limit=20, offset=0 returns all 3 tasks
      const allRes = await request(ctx.httpServer)
        .get('/api/tasks')
        .expect(200);
      const allBody = allRes.body as TaskListDto;
      expect(allBody.total).toBe(3);
      expect(allBody.items).toHaveLength(3);

      // Coerced numeric query strings ?limit=1&offset=1
      const pageRes = await request(ctx.httpServer)
        .get('/api/tasks?limit=1&offset=1')
        .expect(200);
      const pageBody = pageRes.body as TaskListDto;
      expect(pageBody.total).toBe(3);
      expect(pageBody.items).toHaveLength(1);
      expect(pageBody.items[0]?.id).toBe(allBody.items[1]?.id);

      // Filter by status=todo + search keyword
      const searchRes = await request(ctx.httpServer)
        .get('/api/tasks?status=todo&search=trpc')
        .expect(200);
      const searchBody = searchRes.body as TaskListDto;
      expect(searchBody.total).toBe(1);
      expect(searchBody.items[0]?.title).toBe('Configure tRPC router');
      expect(searchBody.items[0]?.description).toBe(
        'Integrate contract stub with NestJS DI',
      );
      expect(searchBody.items[0]?.status).toBe('todo');
    });

    it('returns structured 400 errors with default and custom messages without leaking Zod issue codes', async () => {
      // Invalid @ZodBody on POST (default message, field-level paths)
      const badCreateRes = await request(ctx.httpServer)
        .post('/api/tasks')
        .send({title: '   ', status: 'archived'})
        .expect(400);
      const badCreate = badCreateRes.body as ValidationErrorResponse;
      expect(badCreate).toMatchObject({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Request payload validation failed',
      });
      expect(badCreate.errors.map(issue => issue.path)).toEqual(
        expect.arrayContaining(['title', 'status']),
      );
      for (const issue of badCreate.errors) {
        expect(issue.code).toBeUndefined();
      }

      // Root-level .refine() failure + custom ZodBodyOptions.errorMessage on PATCH
      const emptyPatchRes = await request(ctx.httpServer)
        .patch('/api/tasks/11111111-1111-4111-8111-111111111111')
        .send({})
        .expect(400);
      const emptyPatch = emptyPatchRes.body as ValidationErrorResponse;
      expect(emptyPatch).toEqual({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Task update payload validation failed',
        errors: [
          {
            message: 'At least one field must be provided for update',
          },
        ],
      });
      expect('path' in (emptyPatch.errors[0] ?? {})).toBe(false);

      // Default @ZodParams error message on GET vs custom errorMessage on DELETE
      const badGetParamRes = await request(ctx.httpServer)
        .get('/api/tasks/not-a-uuid')
        .expect(400);
      expect(badGetParamRes.body).toMatchObject({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Route parameter validation failed',
        errors: [expect.objectContaining({path: 'id'})],
      });

      const badDeleteParamRes = await request(ctx.httpServer)
        .delete('/api/tasks/not-a-uuid')
        .expect(400);
      expect(badDeleteParamRes.body).toMatchObject({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Invalid task UUID parameter',
        errors: [expect.objectContaining({path: 'id'})],
      });

      // Invalid @ZodQuery parameters
      const badQueryRes = await request(ctx.httpServer)
        .get('/api/tasks?limit=0&offset=-1&status=unknown')
        .expect(400);
      const badQuery = badQueryRes.body as ValidationErrorResponse;
      expect(badQuery.message).toBe('Query parameter validation failed');
      expect(badQuery.errors.map(issue => issue.path)).toEqual(
        expect.arrayContaining(['status', 'limit', 'offset']),
      );
    });
  });

  describe('Response validation, unknown field stripping, validate: false, and 500 fail-closed', () => {
    it('strips internal fields by default (@ZodResponse) and preserves them when validate: false is set', async () => {
      // Validated list endpoint strips internalRevision & internalLastActor
      const validatedListRes = await request(ctx.httpServer)
        .get('/api/tasks')
        .expect(200);
      const validatedFirstItem = (
        validatedListRes.body as {items: Record<string, unknown>[]}
      ).items[0];
      expect(validatedFirstItem).toBeDefined();
      expect('internalRevision' in (validatedFirstItem ?? {})).toBe(false);
      expect('internalLastActor' in (validatedFirstItem ?? {})).toBe(false);

      // validate: false endpoint skips ZodResponseInterceptor and preserves internal fields
      const rawListRes = await request(ctx.httpServer)
        .get('/api/tasks/raw')
        .expect(200);
      const rawFirstItem = (
        rawListRes.body as {items: Record<string, unknown>[]}
      ).items[0];
      expect(rawFirstItem).toMatchObject({
        internalRevision: 1,
        internalLastActor: 'system-seed',
      });

      // POST & GET /:id also strip internalRevision and internalLastActor from TaskRecord
      const createRes = await request(ctx.httpServer)
        .post('/api/tasks')
        .send({title: 'Verify response stripping'})
        .expect(201);
      const createdBody = createRes.body as Record<string, unknown>;
      const createdId = createdBody.id as string;

      expect(ctx.taskUseCase.inspectRecord(createdId)).toMatchObject({
        internalRevision: 1,
        internalLastActor: 'rest-anonymous',
      });
      expect('internalRevision' in createdBody).toBe(false);
      expect('internalLastActor' in createdBody).toBe(false);

      const getRes = await request(ctx.httpServer)
        .get(`/api/tasks/${createdId}`)
        .expect(200);
      expect(
        'internalRevision' in (getRes.body as Record<string, unknown>),
      ).toBe(false);
    });

    it('fails closed with 500 Internal server error when runtime response violates @ZodResponse schema', async () => {
      const targetId = '11111111-1111-4111-8111-111111111111';
      const originalFindById = ctx.taskUseCase.findById.bind(ctx.taskUseCase);
      ctx.taskUseCase.findById = () => ({
        ...originalFindById(targetId),
        id: 'corrupted-non-uuid-id',
      });

      try {
        const res = await request(ctx.httpServer)
          .get(`/api/tasks/${targetId}`)
          .expect(500);
        expect(res.body).toEqual({
          statusCode: 500,
          message: 'Internal server error',
        });
      } finally {
        ctx.taskUseCase.findById = originalFindById;
      }
    });
  });

  describe('Task CRUD and UseCase BaseError wrapping', () => {
    it('maps ResourceNotFoundError to 404 and DuplicateTaskTitleError to 409 across CRUD operations', async () => {
      const missingId = '00000000-0000-4000-8000-000000000000';

      const createRes = await request(ctx.httpServer)
        .post('/api/tasks')
        .send({
          title: 'Ship REST Package',
          description: 'Complete integration tests',
          status: 'in_progress',
        })
        .expect(201);
      const created = createRes.body as TaskDto;

      // Case-insensitive duplicate title on POST -> 409 Conflict
      const postConflictRes = await request(ctx.httpServer)
        .post('/api/tasks')
        .send({title: 'ship rest package'})
        .expect(409);
      expect(postConflictRes.body).toMatchObject({
        statusCode: 409,
        message: "A task with title 'ship rest package' already exists",
      });

      // Duplicate title against another existing task on PATCH -> 409 Conflict
      const patchConflictRes = await request(ctx.httpServer)
        .patch(`/api/tasks/${created.id}`)
        .send({title: 'Verify OpenAPI schema generation'})
        .expect(409);
      expect(patchConflictRes.body).toMatchObject({
        statusCode: 409,
        message:
          "A task with title 'Verify OpenAPI schema generation' already exists",
      });

      // Valid PATCH -> 200 OK
      const patchRes = await request(ctx.httpServer)
        .patch(`/api/tasks/${created.id}`)
        .send({status: 'done'})
        .expect(200);
      expect((patchRes.body as TaskDto).status).toBe('done');
      expect(ctx.taskUseCase.inspectRecord(created.id)?.internalRevision).toBe(
        2,
      );

      // Missing task on PATCH & DELETE -> 404 Not Found
      await request(ctx.httpServer)
        .patch(`/api/tasks/${missingId}`)
        .send({status: 'done'})
        .expect(404);
      await request(ctx.httpServer)
        .delete(`/api/tasks/${missingId}`)
        .expect(404);

      // Valid DELETE -> 204 No Content, followed by 404 on GET
      await request(ctx.httpServer)
        .delete(`/api/tasks/${created.id}`)
        .expect(204);
      const getDeletedRes = await request(ctx.httpServer)
        .get(`/api/tasks/${created.id}`)
        .expect(404);
      expect(getDeletedRes.body).toMatchObject({
        statusCode: 404,
        message: `Task '${created.id}' was not found`,
      });
    });

    it('fails closed with 500 Internal server error for unwrapped BaseError or unexpected Error', async () => {
      const originalList = ctx.taskUseCase.list.bind(ctx.taskUseCase);
      ctx.taskUseCase.list = () => {
        throw new TransientStorageError('Upstream storage timeout');
      };

      try {
        const res = await request(ctx.httpServer).get('/api/tasks').expect(500);
        expect(res.body).toEqual({
          statusCode: 500,
          message: 'Internal server error',
        });
      } finally {
        ctx.taskUseCase.list = originalList;
      }
    });
  });
});
