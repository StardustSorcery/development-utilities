import {
  PROBLEM_DETAILS_SCHEMA_NAME,
  PROBLEM_JSON_CONTENT_TYPE,
  VALIDATION_PROBLEM_DETAILS_SCHEMA_NAME,
  type ValidationProblemDetails,
} from '@stardustsorcery/nestjs-lib-appcore-rest';
import request from 'supertest';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import type {
  TaskDto,
  TaskListDto,
} from '../presentation/schemas/task.schemas.js';
import {
  MISSING_TASK_ID,
  SEEDED_TASK_ID,
  createExampleApiTestContext,
  expectProblemDetails,
  withStubbedMethod,
  type ExampleApiTestContext,
} from './test-harness.js';

interface OpenApiSchemaNode {
  readonly $ref?: string;
  readonly type?: string;
  readonly required?: readonly string[];
  readonly properties?: Readonly<Record<string, OpenApiSchemaNode>>;
  readonly items?: OpenApiSchemaNode;
  readonly enum?: readonly unknown[];
  readonly minimum?: number;
  readonly maximum?: number;
}

interface OpenApiResponseEntry {
  readonly description?: string;
  readonly content?: Readonly<
    Record<string, {readonly schema?: OpenApiSchemaNode}>
  >;
}

interface OpenApiOperation {
  readonly parameters?: readonly {
    readonly name: string;
    readonly in: string;
    readonly required?: boolean;
    readonly description?: string;
  }[];
  readonly requestBody?: {
    readonly required?: boolean;
    readonly description?: string;
    readonly content?: Readonly<
      Record<string, {readonly schema?: OpenApiSchemaNode}>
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
  readonly tags?: readonly {readonly name: string}[];
  readonly components?: {
    readonly securitySchemes?: Readonly<Record<string, unknown>>;
    readonly schemas?: Readonly<Record<string, OpenApiSchemaNode>>;
  };
  readonly paths: Readonly<
    Record<string, Readonly<Record<string, OpenApiOperation>>>
  >;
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

function resolveOpenApiSchema(
  schema: OpenApiSchemaNode | undefined,
  spec: OpenApiSpecDocument,
): OpenApiSchemaNode {
  if (!schema) {
    throw new Error('Expected OpenAPI schema node to be defined');
  }
  if (schema.$ref !== undefined) {
    const name = schema.$ref.replace('#/components/schemas/', '');
    const resolved = spec.components?.schemas?.[name];
    if (!resolved) {
      throw new Error(`Unresolved OpenAPI component schema: ${name}`);
    }
    return resolved;
  }
  return schema;
}

function assertConformsToOpenApiSchema(
  value: unknown,
  rawSchema: OpenApiSchemaNode | undefined,
  spec: OpenApiSpecDocument,
): void {
  const schema = resolveOpenApiSchema(rawSchema, spec);
  if (schema.enum !== undefined) {
    expect(schema.enum).toContain(value);
  }

  switch (schema.type) {
    case 'object': {
      expect(
        typeof value === 'object' && value !== null && !Array.isArray(value),
      ).toBe(true);
      const record = value as Record<string, unknown>;
      for (const reqKey of schema.required ?? []) {
        expect(record[reqKey]).toBeDefined();
      }
      if (schema.properties) {
        for (const [key, propVal] of Object.entries(record)) {
          const propSchema = schema.properties[key];
          if (propSchema && propVal !== undefined) {
            assertConformsToOpenApiSchema(propVal, propSchema, spec);
          }
        }
      }
      break;
    }
    case 'array': {
      expect(Array.isArray(value)).toBe(true);
      for (const item of value as unknown[]) {
        if (schema.items) {
          assertConformsToOpenApiSchema(item, schema.items, spec);
        }
      }
      break;
    }
    case 'integer': {
      expect(typeof value === 'number' && Number.isInteger(value)).toBe(true);
      if (schema.minimum !== undefined) {
        expect(value as number).toBeGreaterThanOrEqual(schema.minimum);
      }
      if (schema.maximum !== undefined) {
        expect(value as number).toBeLessThanOrEqual(schema.maximum);
      }
      break;
    }
    case 'number':
      expect(typeof value).toBe('number');
      break;
    case 'string':
      expect(typeof value).toBe('string');
      break;
    case 'boolean':
      expect(typeof value).toBe('boolean');
      break;
    default:
      break;
  }
}

describe('REST integration (@stardustsorcery/nestjs-lib-appcore-rest & lib-common)', () => {
  let ctx: ExampleApiTestContext;

  beforeEach(async () => {
    ctx = await createExampleApiTestContext();
  });

  afterEach(async () => {
    await ctx.close();
  });

  describe('Swagger UI, OpenAPI 3.0 generation, runtime schema conformance, and production toggle', () => {
    it('serves Swagger UI at /docs, registers RFC 9457 component schemas at /docs-json, and strips all $schema keys', async () => {
      const uiRes = await request(ctx.httpServer).get('/docs/').expect(200);
      expect(uiRes.headers['content-type']).toContain('text/html');

      const jsonRes = await request(ctx.httpServer)
        .get('/docs-json')
        .expect(200);
      const spec = jsonRes.body as OpenApiSpecDocument;

      expect(spec.openapi).toMatch(/^3\.0\./);
      expect(spec.info).toMatchObject({title: 'Example API', version: '1.0.0'});
      expect(spec.tags).toEqual(
        expect.arrayContaining([expect.objectContaining({name: 'Tasks'})]),
      );
      expect(spec.components?.securitySchemes?.bearer).toBeDefined();
      expect(
        spec.components?.schemas?.[PROBLEM_DETAILS_SCHEMA_NAME],
      ).toMatchObject({type: 'object', required: ['type', 'title', 'status']});
      expect(
        spec.components?.schemas?.[VALIDATION_PROBLEM_DETAILS_SCHEMA_NAME],
      ).toMatchObject({
        type: 'object',
        required: ['type', 'title', 'status', 'errors'],
      });
      expect(hasDollarSchemaKey(spec)).toBe(false);
    });

    it('documents @ZodQuery, @ZodParams, @ZodBody, @ZodResponse (including bodyless 204), and @ApiProblemResponse under /api prefix', async () => {
      const res = await request(ctx.httpServer).get('/docs-json').expect(200);
      const spec = res.body as OpenApiSpecDocument;

      expect(spec.paths['/api/tasks/raw']?.get?.responses['200']).toMatchObject(
        {description: 'Raw task list (runtime response validation skipped)'},
      );

      const listOp = spec.paths['/api/tasks']?.get;
      expect(listOp?.parameters).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'status',
            in: 'query',
            required: false,
          }),
          expect.objectContaining({
            name: 'search',
            in: 'query',
            required: false,
          }),
          expect.objectContaining({
            name: 'limit',
            in: 'query',
            required: false,
          }),
          expect.objectContaining({
            name: 'offset',
            in: 'query',
            required: false,
          }),
        ]),
      );
      expect(listOp?.responses['400']).toMatchObject({
        description: 'Validation failed',
        content: {
          [PROBLEM_JSON_CONTENT_TYPE]: {
            schema: {
              $ref: `#/components/schemas/${VALIDATION_PROBLEM_DETAILS_SCHEMA_NAME}`,
            },
          },
        },
      });

      const getByIdOp = spec.paths['/api/tasks/{id}']?.get;
      expect(getByIdOp?.parameters).toEqual([
        expect.objectContaining({name: 'id', in: 'path', required: true}),
      ]);
      expect(getByIdOp?.responses['404']).toMatchObject({
        description: 'Task not found',
        content: {
          [PROBLEM_JSON_CONTENT_TYPE]: {
            schema: {
              $ref: `#/components/schemas/${PROBLEM_DETAILS_SCHEMA_NAME}`,
            },
          },
        },
      });

      const createOp = spec.paths['/api/tasks']?.post;
      expect(createOp?.requestBody).toMatchObject({
        required: true,
        description: 'Task creation payload',
        content: {
          'application/json': {
            schema: {
              required: ['title'],
              properties: {status: {default: 'todo'}},
            },
          },
        },
      });

      const deleteOp = spec.paths['/api/tasks/{id}']?.delete;
      expect(deleteOp?.responses['204']?.description).toBe('Task deleted');
      expect(deleteOp?.responses['204']?.content).toBeUndefined();
    });

    it('guarantees runtime 200, 201, 400, 404, and 409 HTTP responses conform to their documented OpenAPI /docs-json schemas', async () => {
      const specRes = await request(ctx.httpServer)
        .get('/docs-json')
        .expect(200);
      const spec = specRes.body as OpenApiSpecDocument;

      const listRes = await request(ctx.httpServer)
        .get('/api/tasks')
        .expect(200);
      assertConformsToOpenApiSchema(
        listRes.body,
        spec.paths['/api/tasks']?.get?.responses['200']?.content?.[
          'application/json'
        ]?.schema,
        spec,
      );

      const createRes = await request(ctx.httpServer)
        .post('/api/tasks')
        .send({title: 'OpenAPI runtime parity'})
        .expect(201);
      assertConformsToOpenApiSchema(
        createRes.body,
        spec.paths['/api/tasks']?.post?.responses['201']?.content?.[
          'application/json'
        ]?.schema,
        spec,
      );

      const badCreateRes = await request(ctx.httpServer)
        .post('/api/tasks')
        .send({title: ''});
      expectProblemDetails(badCreateRes, 400);
      assertConformsToOpenApiSchema(
        badCreateRes.body,
        spec.paths['/api/tasks']?.post?.responses['400']?.content?.[
          PROBLEM_JSON_CONTENT_TYPE
        ]?.schema,
        spec,
      );

      const conflictRes = await request(ctx.httpServer)
        .post('/api/tasks')
        .send({title: 'openapi runtime parity'});
      expectProblemDetails(conflictRes, 409);
      assertConformsToOpenApiSchema(
        conflictRes.body,
        spec.paths['/api/tasks']?.post?.responses['409']?.content?.[
          PROBLEM_JSON_CONTENT_TYPE
        ]?.schema,
        spec,
      );

      const notFoundRes = await request(ctx.httpServer).get(
        `/api/tasks/${MISSING_TASK_ID}`,
      );
      expectProblemDetails(notFoundRes, 404);
      assertConformsToOpenApiSchema(
        notFoundRes.body,
        spec.paths['/api/tasks/{id}']?.get?.responses['404']?.content?.[
          PROBLEM_JSON_CONTENT_TYPE
        ]?.schema,
        spec,
      );
    });

    it('disables /docs and /docs-json endpoints when setupSwagger({ enabled: false }) is configured for production', async () => {
      const prodCtx = await createExampleApiTestContext({
        swaggerEnabled: false,
      });
      try {
        expect(prodCtx.openApiDocument.paths['/api/tasks']).toBeDefined();
        await request(prodCtx.httpServer).get('/docs').expect(404);
        await request(prodCtx.httpServer).get('/docs-json').expect(404);
        await request(prodCtx.httpServer).get('/api/tasks').expect(200);
      } finally {
        await prodCtx.close();
      }
    });
  });

  describe('Input validation, coercion, RFC 9457 Problem Details formatting, and malformed JSON', () => {
    it('coerces @ZodQuery pagination parameters and applies status/search filters', async () => {
      await request(ctx.httpServer)
        .post('/api/tasks')
        .send({
          title: '  Configure tRPC router  ',
          description: '  Integrate contract stub with NestJS DI  ',
        })
        .expect(201);

      const allRes = await request(ctx.httpServer)
        .get('/api/tasks')
        .expect(200);
      const allBody = allRes.body as TaskListDto;
      expect(allBody.total).toBe(3);

      const pageRes = await request(ctx.httpServer)
        .get('/api/tasks?limit=1&offset=1')
        .expect(200);
      const pageBody = pageRes.body as TaskListDto;
      expect(pageBody.items).toHaveLength(1);
      expect(pageBody.items[0]?.id).toBe(allBody.items[1]?.id);

      const searchRes = await request(ctx.httpServer)
        .get('/api/tasks?status=todo&search=trpc')
        .expect(200);
      const searchBody = searchRes.body as TaskListDto;
      expect(searchBody.total).toBe(1);
      expect(searchBody.items[0]?.title).toBe('Configure tRPC router');
      expect(searchBody.items[0]?.description).toBe(
        'Integrate contract stub with NestJS DI',
      );
    });

    it('returns RFC 9457 application/problem+json validation errors with requestId, query-stripped instance, and zero Zod AST leakage', async () => {
      const badCreateRes = await request(ctx.httpServer)
        .post('/api/tasks')
        .set('x-request-id', 'req-rest-val-01')
        .send({title: '   ', status: 'archived'});
      expect(badCreateRes.headers['content-type']).toBe(
        'application/problem+json; charset=utf-8',
      );
      expect(badCreateRes.headers['x-request-id']).toBe('req-rest-val-01');
      const badCreate = expectProblemDetails<ValidationProblemDetails>(
        badCreateRes,
        400,
        {
          type: 'about:blank',
          title: 'Bad Request',
          detail: 'Request payload validation failed',
          instance: '/api/tasks',
          code: 'VALIDATION_FAILED',
          requestId: 'req-rest-val-01',
        },
      );
      expect(badCreate.errors.map(issue => issue.path)).toEqual(
        expect.arrayContaining(['title', 'status']),
      );
      for (const issue of badCreate.errors) {
        expect('code' in issue).toBe(false);
      }

      const emptyPatchRes = await request(ctx.httpServer)
        .patch(`/api/tasks/${SEEDED_TASK_ID}`)
        .set('x-request-id', 'req-rest-val-02')
        .send({});
      const emptyPatch = expectProblemDetails<ValidationProblemDetails>(
        emptyPatchRes,
        400,
        {
          detail: 'Task update payload validation failed',
          instance: `/api/tasks/${SEEDED_TASK_ID}`,
          code: 'VALIDATION_FAILED',
          requestId: 'req-rest-val-02',
          errors: [{message: 'At least one field must be provided for update'}],
        },
      );
      expect('path' in (emptyPatch.errors[0] ?? {})).toBe(false);

      const badGetParamRes = await request(ctx.httpServer).get(
        '/api/tasks/not-a-uuid?apiKey=secret-query-token',
      );
      expectProblemDetails<ValidationProblemDetails>(badGetParamRes, 400, {
        detail: 'Route parameter validation failed',
        instance: '/api/tasks/not-a-uuid',
        code: 'VALIDATION_FAILED',
        errors: [expect.objectContaining({path: 'id'})],
      });
      expect(JSON.stringify(badGetParamRes.body)).not.toContain(
        'secret-query-token',
      );

      const badDeleteParamRes = await request(ctx.httpServer).delete(
        '/api/tasks/not-a-uuid',
      );
      expectProblemDetails(badDeleteParamRes, 400, {
        detail: 'Invalid task UUID parameter',
        code: 'VALIDATION_FAILED',
      });

      const badQueryRes = await request(ctx.httpServer).get(
        '/api/tasks?limit=0&offset=-1&status=unknown',
      );
      const badQuery = expectProblemDetails<ValidationProblemDetails>(
        badQueryRes,
        400,
        {detail: 'Query parameter validation failed', instance: '/api/tasks'},
      );
      expect(badQuery.errors.map(issue => issue.path)).toEqual(
        expect.arrayContaining(['status', 'limit', 'offset']),
      );
    });

    it('formats malformed JSON bodies (400) and unknown routes (404) as RFC 9457 Problem Details without leaking query secrets', async () => {
      const malformedRes = await request(ctx.httpServer)
        .post('/api/tasks')
        .set('Content-Type', 'application/json')
        .set('x-request-id', 'req-malformed-rest-1')
        .send('{"title": "unterminated');

      expect(malformedRes.headers['x-request-id']).toBe('req-malformed-rest-1');
      expectProblemDetails(malformedRes, 400, {
        type: 'about:blank',
        title: 'Bad Request',
        instance: '/api/tasks',
        code: 'BAD_REQUEST',
        requestId: 'req-malformed-rest-1',
      });

      const unknownRouteRes = await request(ctx.httpServer).get(
        '/api/nonexistent-endpoint?access_token=top-secret-123',
      );
      expectProblemDetails(unknownRouteRes, 404, {
        type: 'about:blank',
        title: 'Not Found',
        detail: 'Cannot GET /api/nonexistent-endpoint',
        instance: '/api/nonexistent-endpoint',
        code: 'NOT_FOUND',
      });
      expect(JSON.stringify(unknownRouteRes.body)).not.toContain(
        'top-secret-123',
      );
    });
  });

  describe('Response validation, field stripping, and 5xx secret masking', () => {
    it('strips internal fields on @ZodResponse (including @Post() 201) and preserves them when validate: false is set', async () => {
      const validatedListRes = await request(ctx.httpServer)
        .get('/api/tasks')
        .expect(200);
      const validatedFirstItem = (
        validatedListRes.body as {items: Record<string, unknown>[]}
      ).items[0];
      expect('internalRevision' in (validatedFirstItem ?? {})).toBe(false);
      expect('internalLastActor' in (validatedFirstItem ?? {})).toBe(false);
      expect('internalLastRequestId' in (validatedFirstItem ?? {})).toBe(false);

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

      const createRes = await request(ctx.httpServer)
        .post('/api/tasks')
        .set('x-request-id', 'req-strip-check-99')
        .send({title: 'Verify response stripping'})
        .expect(201);
      const createdBody = createRes.body as Record<string, unknown>;
      const createdId = createdBody.id as string;

      expect(ctx.taskUseCase.inspectRecord(createdId)).toMatchObject({
        internalRevision: 1,
        internalLastActor: 'rest-anonymous',
        internalLastRequestId: 'req-strip-check-99',
      });
      expect('internalRevision' in createdBody).toBe(false);
      expect('internalLastActor' in createdBody).toBe(false);
      expect('internalLastRequestId' in createdBody).toBe(false);
    });

    it('fails closed with masked 500 Problem Details on @ZodResponse contract violations and unhandled raw Errors while recording unredacted server telemetry', async () => {
      const seedTask = ctx.taskUseCase.findById(SEEDED_TASK_ID);
      await withStubbedMethod(
        ctx.taskUseCase,
        'findById',
        () =>
          ({
            ...seedTask,
            id: 'corrupted-non-uuid-id',
            leakedSecret: 'top-secret-field-value',
          }) as TaskDto,
        async () => {
          const badOutputRes = await request(ctx.httpServer)
            .get(`/api/tasks/${SEEDED_TASK_ID}`)
            .set('x-request-id', 'req-rest-500-out');
          const problem = expectProblemDetails(badOutputRes, 500, {
            type: 'about:blank',
            title: 'Internal Server Error',
            instance: `/api/tasks/${SEEDED_TASK_ID}`,
            code: 'INTERNAL_ERROR',
            requestId: 'req-rest-500-out',
          }) as unknown as Record<string, unknown>;
          expect(problem.detail).toBeUndefined();
          expect(problem.errors).toBeUndefined();
          expect(JSON.stringify(badOutputRes.body)).not.toContain(
            'top-secret-field-value',
          );
        },
      );

      await withStubbedMethod(
        ctx.taskUseCase,
        'list',
        () => {
          throw new Error(
            'postgres://admin:dbsecret123@prod-db.internal:5432/app ECONNREFUSED',
          );
        },
        async () => {
          const rawErrRes = await request(ctx.httpServer)
            .get('/api/tasks')
            .set('x-request-id', 'req-rest-500-raw');
          const problem = expectProblemDetails(rawErrRes, 500, {
            title: 'Internal Server Error',
            instance: '/api/tasks',
            code: 'INTERNAL_ERROR',
            requestId: 'req-rest-500-raw',
          });
          expect(problem.detail).toBeUndefined();
          expect(JSON.stringify(rawErrRes.body)).not.toContain('dbsecret123');
        },
      );

      expect(ctx.restErrors).toContainEqual({
        status: 500,
        code: 'INTERNAL_ERROR',
        requestId: 'req-rest-500-raw',
        isDomainError: false,
        exceptionMessage:
          'postgres://admin:dbsecret123@prod-db.internal:5432/app ECONNREFUSED',
      });
    });
  });

  describe('Zero-boilerplate Task CRUD and automatic BaseError -> RFC 9457 translation', () => {
    it('automatically translates ResourceNotFoundError to 404 and DuplicateTaskTitleError to 409 without controller try/catch', async () => {
      const createRes = await request(ctx.httpServer)
        .post('/api/tasks')
        .send({
          title: 'Ship REST Package',
          description: 'Complete integration tests',
          status: 'in_progress',
        })
        .expect(201);
      const created = createRes.body as TaskDto;

      const postConflictRes = await request(ctx.httpServer)
        .post('/api/tasks')
        .send({title: 'ship rest package'});
      expectProblemDetails(postConflictRes, 409, {
        title: 'Conflict',
        detail: "A task with title 'ship rest package' already exists",
        instance: '/api/tasks',
        code: 'DUPLICATE_TASK_TITLE',
      });

      const patchConflictRes = await request(ctx.httpServer)
        .patch(`/api/tasks/${created.id}`)
        .send({title: 'Verify OpenAPI schema generation'});
      expectProblemDetails(patchConflictRes, 409, {
        code: 'DUPLICATE_TASK_TITLE',
      });

      const patchRes = await request(ctx.httpServer)
        .patch(`/api/tasks/${created.id}`)
        .send({status: 'done'})
        .expect(200);
      expect((patchRes.body as TaskDto).status).toBe('done');
      expect(ctx.taskUseCase.inspectRecord(created.id)?.internalRevision).toBe(
        2,
      );

      const missingPatchRes = await request(ctx.httpServer)
        .patch(`/api/tasks/${MISSING_TASK_ID}`)
        .send({status: 'done'});
      expectProblemDetails(missingPatchRes, 404, {
        title: 'Not Found',
        detail: `Task '${MISSING_TASK_ID}' was not found`,
        code: 'RESOURCE_NOT_FOUND',
      });

      await request(ctx.httpServer)
        .delete(`/api/tasks/${MISSING_TASK_ID}`)
        .expect(404);

      const deleteRes = await request(ctx.httpServer)
        .delete(`/api/tasks/${created.id}`)
        .expect(204);
      expect(deleteRes.text).toBe('');

      const getDeletedRes = await request(ctx.httpServer).get(
        `/api/tasks/${created.id}`,
      );
      expectProblemDetails(getDeletedRes, 404, {
        detail: `Task '${created.id}' was not found`,
        instance: `/api/tasks/${created.id}`,
        code: 'RESOURCE_NOT_FOUND',
      });
    });
  });
});
