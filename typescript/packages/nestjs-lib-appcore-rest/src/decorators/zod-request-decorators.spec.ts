import {Controller, Get, Patch} from '@nestjs/common';
import {ApiOperation} from '@nestjs/swagger';
import {Test} from '@nestjs/testing';
import request from 'supertest';
import {describe, expect, it} from 'vitest';
import {z} from 'zod';
import {AppCoreRestModule} from '../module/appcore-rest.module.js';
import {setupSwagger} from '../swagger/setup-swagger.js';
import {
  applyOpenApiMetadata,
  extractObjectParameterSchemas,
} from './openapi-param-metadata.js';
import {ZodBody} from './zod-body.decorator.js';
import {ZodParams} from './zod-params.decorator.js';
import {ZodQuery} from './zod-query.decorator.js';

const itemParamSchema = z.object({
  id: z.uuid().describe('Item UUID'),
});

const searchQuerySchema = z.object({
  q: z.string().min(1).describe('Query string'),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(20)
    .describe('Page size'),
  uppercase: z.enum(['true', 'false']).optional().describe('Uppercase flag'),
});

const updateNoteSchema = z.object({
  title: z.string().trim().min(2).describe('Note title'),
});

@Controller('items')
class RequestDecoratorsTestController {
  @Get('search')
  search(
    @ZodQuery(searchQuerySchema)
    query: z.output<typeof searchQuerySchema>,
  ) {
    const result = query.uppercase === 'true' ? query.q.toUpperCase() : query.q;
    return {result, limit: query.limit};
  }

  @Patch(':id')
  @ApiOperation({summary: 'Update item note'})
  update(
    @ZodParams(itemParamSchema) params: z.output<typeof itemParamSchema>,
    @ZodBody(updateNoteSchema, {
      description: 'Note update payload',
      errorMessage: 'Invalid note body',
    })
    body: z.output<typeof updateNoteSchema>,
  ) {
    return {id: params.id, title: body.title};
  }
}

describe('Zod request decorators & OpenAPI parameter metadata', () => {
  it('extracts parameter schemas, rejects non-object schemas with TypeError, and ignores invalid applyOpenApiMetadata targets', () => {
    const extracted = extractObjectParameterSchemas(searchQuerySchema, false);
    expect(extracted).toMatchObject([
      {
        name: 'q',
        required: true,
        description: 'Query string',
        schema: {type: 'string', minLength: 1},
      },
      {
        name: 'limit',
        required: false,
        description: 'Page size',
        schema: {type: 'integer', default: 20},
      },
      {
        name: 'uppercase',
        required: false,
        description: 'Uppercase flag',
      },
    ]);
    expect('description' in (extracted[0]?.schema ?? {})).toBe(false);
    expect(
      extractObjectParameterSchemas(searchQuerySchema, true).every(
        param => param.required,
      ),
    ).toBe(true);

    expect(() => ZodQuery(z.string())).toThrow(TypeError);
    expect(() => ZodParams(z.uuid())).toThrow(TypeError);
    expect(() =>
      extractObjectParameterSchemas(
        z.record(z.string(), z.string()),
        true,
        '@ZodParams',
      ),
    ).toThrow(/@ZodParams requires a Zod object schema/);
    expect(() =>
      extractObjectParameterSchemas(
        z.union([z.object({a: z.string()}), z.object({b: z.string()})]),
        false,
        '@ZodQuery',
      ),
    ).toThrow(TypeError);

    class Sample {
      value = 42;
    }
    expect(() => {
      applyOpenApiMetadata(Sample, undefined, []);
      applyOpenApiMetadata(Sample.prototype, 'missingMethod', []);
      applyOpenApiMetadata(new Sample(), 'value', []);
    }).not.toThrow();
  });

  it('validates and coerces @ZodQuery, @ZodParams, and @ZodBody at runtime and registers deduplicated OpenAPI 3.0 metadata', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppCoreRestModule.forRoot({logger: false})],
      controllers: [RequestDecoratorsTestController],
    }).compile();

    const app = moduleRef.createNestApplication();
    const document = setupSwagger(app, {title: 'Request Decorators Spec'});
    await app.init();
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    try {
      const validId = '11111111-1111-4111-8111-111111111111';

      // @ZodQuery coercion + default
      const queryOk = await request(httpServer)
        .get('/items/search?q=hello&uppercase=true')
        .expect(200);
      expect(queryOk.body).toEqual({result: 'HELLO', limit: 20});

      const queryBad = await request(httpServer)
        .get('/items/search?q=hello&uppercase=invalid')
        .expect(400);
      expect(queryBad.headers['content-type']).toContain(
        'application/problem+json',
      );
      expect(queryBad.body).toMatchObject({
        status: 400,
        detail: 'Query parameter validation failed',
        code: 'VALIDATION_FAILED',
        errors: [expect.objectContaining({path: 'uppercase'})],
      });

      // Combined @ZodParams + @ZodBody trimming & custom errorMessage
      const patchOk = await request(httpServer)
        .patch(`/items/${validId}`)
        .send({title: '  Trimmed  '})
        .expect(200);
      expect(patchOk.body).toEqual({id: validId, title: 'Trimmed'});

      const badParam = await request(httpServer)
        .patch('/items/not-a-uuid')
        .send({title: 'Valid'})
        .expect(400);
      expect(badParam.body).toMatchObject({
        status: 400,
        detail: 'Route parameter validation failed',
        code: 'VALIDATION_FAILED',
        errors: [expect.objectContaining({path: 'id'})],
      });

      const badBody = await request(httpServer)
        .patch(`/items/${validId}`)
        .send({title: 'x'})
        .expect(400);
      expect(badBody.body).toMatchObject({
        status: 400,
        detail: 'Invalid note body',
        code: 'VALIDATION_FAILED',
        errors: [expect.objectContaining({path: 'title'})],
      });

      // OpenAPI metadata verification (including deduplicated 400 on combined @ZodParams + @ZodBody)
      const searchOp = document.paths['/items/search']?.get;
      expect(searchOp?.parameters).toEqual(
        expect.arrayContaining([
          expect.objectContaining({name: 'q', in: 'query', required: true}),
          expect.objectContaining({
            name: 'limit',
            in: 'query',
            required: false,
          }),
        ]),
      );

      const patchOp = document.paths['/items/{id}']?.patch;
      expect(patchOp?.parameters).toEqual([
        expect.objectContaining({
          name: 'id',
          in: 'path',
          required: true,
          description: 'Item UUID',
        }),
      ]);
      expect(patchOp?.requestBody).toMatchObject({
        required: true,
        description: 'Note update payload',
      });
      expect(patchOp?.responses['400']).toMatchObject({
        description: 'Validation failed',
        content: {
          'application/problem+json': {
            schema: {$ref: '#/components/schemas/ValidationProblemDetails'},
          },
        },
      });
    } finally {
      await app.close();
    }
  });
});
