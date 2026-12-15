import {
  Controller,
  Delete,
  Get,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import {Test} from '@nestjs/testing';
import request from 'supertest';
import {describe, expect, it} from 'vitest';
import {z} from 'zod';
import {AppCoreRestModule} from '../module/appcore-rest.module.js';
import {setupSwagger} from '../swagger/setup-swagger.js';
import {ApiProblemResponse} from './api-problem-response.decorator.js';
import {ZodResponse} from './zod-response.decorator.js';

const itemSchema = z.object({
  id: z.uuid(),
  title: z.string(),
});

const legacyErrorSchema = z.object({
  statusCode: z.number().int(),
  message: z.string(),
});

@Controller('items')
class ResponseTestController {
  @Get('validated')
  @ZodResponse({
    status: HttpStatus.OK,
    schema: itemSchema,
    description: 'Validated item',
  })
  @ZodResponse({
    status: HttpStatus.NOT_FOUND,
    schema: legacyErrorSchema,
    description: 'Item not found',
  })
  getValidated() {
    return {
      id: '11111111-1111-4111-8111-111111111111',
      title: 'Sample',
      internalSecret: 'must-be-stripped',
    };
  }

  @Post('implicit-201')
  @ZodResponse({
    schema: itemSchema,
    description: 'Created item with omitted status',
  })
  createImplicit201() {
    return {
      id: '11111111-1111-4111-8111-111111111111',
      title: 'Created',
      passwordHash: 'must-be-stripped-on-201',
    };
  }

  @Get('accepted-202')
  @ZodResponse({
    status: HttpStatus.ACCEPTED,
    schema: itemSchema,
    description: 'Accepted item without separate @HttpCode',
  })
  getAccepted202() {
    return {
      id: '11111111-1111-4111-8111-111111111111',
      title: 'Queued',
      internalSecret: 'must-be-stripped-on-202',
    };
  }

  @Post('explicit-200')
  @ZodResponse({
    status: HttpStatus.OK,
    schema: itemSchema,
    description: 'POST returning 200 without separate @HttpCode',
  })
  postExplicit200() {
    return {
      id: '11111111-1111-4111-8111-111111111111',
      title: 'SyncResult',
      internalSecret: 'must-be-stripped-on-post-200',
    };
  }

  @Delete('no-content')
  @ZodResponse({
    status: HttpStatus.NO_CONTENT,
    description: 'Deleted cleanly',
  })
  removeNoContent(): void {
    return;
  }

  @Get('skipped')
  @ZodResponse({
    schema: itemSchema,
    description: 'Unvalidated item',
    validate: false,
  })
  getValidationSkipped() {
    return {
      id: 'not-a-uuid',
      title: 'Raw',
      extraField: 'preserved-when-disabled',
    };
  }

  @Get('broken')
  @ZodResponse({schema: itemSchema})
  getBrokenRuntimePayload(): z.output<typeof itemSchema> {
    return {id: 'not-a-uuid', title: 'Broken'};
  }

  @Get(':id')
  @ZodResponse({status: HttpStatus.OK, schema: itemSchema})
  @ApiProblemResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Item missing',
  })
  getOrThrow(@Param('id') id: string) {
    if (id === 'missing') {
      throw new NotFoundException('Item missing');
    }
    return {id, title: 'Found'};
  }
}

describe('ZodResponse & ApiProblemResponse decorators', () => {
  it('enforces compile-time return type checking for 2xx JSON and 204 empty-body responses', () => {
    class CompileTimeCheckController {
      // @ts-expect-error 2xx ZodResponse rejects methods whose return type does not match the schema
      @ZodResponse({status: HttpStatus.OK, schema: itemSchema})
      invalidReturn() {
        return {id: '11111111-1111-4111-8111-111111111111', wrongKey: 123};
      }

      // @ts-expect-error 204 bodyless ZodResponse rejects non-void return values
      @ZodResponse({status: HttpStatus.NO_CONTENT})
      invalidNoContentReturn() {
        return {unexpected: true};
      }
    }

    expect(CompileTimeCheckController).toBeDefined();
  });

  it('strips secrets across GET 200, POST implicit 201, auto-HttpCode 202/200, bodyless 204, and fails closed with 500 on broken output', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppCoreRestModule.forRoot({logger: false})],
      controllers: [ResponseTestController],
    }).compile();

    const app = moduleRef.createNestApplication();
    app.useLogger(false);
    const document = setupSwagger(app, {title: 'Response Spec API'});
    await app.init();
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    try {
      // Default (validate: true) on GET 200 strips unknown fields
      const validatedRes = await request(httpServer)
        .get('/items/validated')
        .expect(200);
      expect(validatedRes.body).toEqual({
        id: '11111111-1111-4111-8111-111111111111',
        title: 'Sample',
      });

      // POST with @ZodResponse({ schema }) (omitted status) still strips secrets on 201 Created!
      const post201Res = await request(httpServer)
        .post('/items/implicit-201')
        .expect(201);
      expect(post201Res.body).toEqual({
        id: '11111111-1111-4111-8111-111111111111',
        title: 'Created',
      });

      // Explicit 2xx status automatically sets @HttpCode(202) and @HttpCode(200) and strips secrets
      const acceptedRes = await request(httpServer)
        .get('/items/accepted-202')
        .expect(202);
      expect(acceptedRes.body).toEqual({
        id: '11111111-1111-4111-8111-111111111111',
        title: 'Queued',
      });

      const post200Res = await request(httpServer)
        .post('/items/explicit-200')
        .expect(200);
      expect(post200Res.body).toEqual({
        id: '11111111-1111-4111-8111-111111111111',
        title: 'SyncResult',
      });

      // Bodyless 204 No Content sets @HttpCode(204) and emits no OpenAPI content schema
      await request(httpServer).delete('/items/no-content').expect(204);
      const deleteNoContentOp = document.paths['/items/no-content']?.delete;
      expect(deleteNoContentOp?.responses['204']).toEqual({
        description: 'Deleted cleanly',
      });

      // validate: false skips runtime parsing/stripping
      const skippedRes = await request(httpServer)
        .get('/items/skipped')
        .expect(200);
      expect(skippedRes.body).toEqual({
        id: 'not-a-uuid',
        title: 'Raw',
        extraField: 'preserved-when-disabled',
      });

      // Runtime contract violation fails closed with masked 500 Problem Details
      const brokenRes = await request(httpServer)
        .get('/items/broken')
        .expect(500);
      expect(brokenRes.headers['content-type']).toContain(
        'application/problem+json',
      );
      expect(brokenRes.body).toMatchObject({
        type: 'about:blank',
        title: 'Internal Server Error',
        status: 500,
        code: 'INTERNAL_ERROR',
      });
      expect('detail' in (brokenRes.body as object)).toBe(false);

      // Thrown NotFoundException -> 404 Problem Details + OpenAPI application/problem+json
      const notFoundRes = await request(httpServer)
        .get('/items/missing')
        .expect(404);
      expect(notFoundRes.headers['content-type']).toContain(
        'application/problem+json',
      );
      expect(notFoundRes.body).toMatchObject({
        status: 404,
        title: 'Not Found',
        detail: 'Item missing',
      });

      const getByIdOp = document.paths['/items/{id}']?.get;
      expect(getByIdOp?.responses['404']).toMatchObject({
        description: 'Item missing',
        content: {
          'application/problem+json': {
            schema: {$ref: '#/components/schemas/ProblemDetails'},
          },
        },
      });
    } finally {
      await app.close();
    }
  });
});
