import 'reflect-metadata';
import {
  Controller,
  Get,
  HttpStatus,
  NotFoundException,
  Param,
} from '@nestjs/common';
import {Test} from '@nestjs/testing';
import request from 'supertest';
import {z} from 'zod';
import {setupSwagger} from '../swagger/setup-swagger.js';
import {ZodResponse} from './zod-response.decorator.js';

const itemSchema = z.object({
  id: z.uuid(),
  title: z.string(),
});

const errorSchema = z.object({
  statusCode: z.number().int(),
  error: z.string().optional(),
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
    schema: errorSchema,
    description: 'Item not found',
  })
  getValidated() {
    return {
      id: '11111111-1111-4111-8111-111111111111',
      title: 'Sample',
      internalSecret: 'must-be-stripped',
    };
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
  @ZodResponse({status: HttpStatus.NOT_FOUND, schema: errorSchema})
  getOrThrow(@Param('id') id: string) {
    if (id === 'missing') {
      throw new NotFoundException('Item missing');
    }
    return {id, title: 'Found'};
  }
}

describe('ZodResponse decorator', () => {
  it('enforces compile-time return type checking for 2xx status codes', () => {
    class CompileTimeCheckController {
      // @ts-expect-error 2xx ZodResponse rejects methods whose return type does not match the schema
      @ZodResponse({status: HttpStatus.OK, schema: itemSchema})
      invalidReturn() {
        return {id: '11111111-1111-4111-8111-111111111111', wrongKey: 123};
      }
    }

    expect(CompileTimeCheckController).toBeDefined();
  });

  it('parses and strips responses by default, supports validate: false opt-out, and populates OpenAPI responses', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ResponseTestController],
    }).compile();

    const app = moduleRef.createNestApplication();
    app.useLogger(false);
    const document = setupSwagger(app, {title: 'Response Spec API'});
    await app.init();
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    try {
      // Default (validate: true): strips unknown fields while keeping valid schema properties
      const validatedRes = await request(httpServer)
        .get('/items/validated')
        .expect(200);
      expect(validatedRes.body).toEqual({
        id: '11111111-1111-4111-8111-111111111111',
        title: 'Sample',
      });

      // validate: false: skips runtime parsing/stripping
      const skippedRes = await request(httpServer)
        .get('/items/skipped')
        .expect(200);
      expect(skippedRes.body).toEqual({
        id: 'not-a-uuid',
        title: 'Raw',
        extraField: 'preserved-when-disabled',
      });

      // Runtime contract violation on default validate: true -> 500 Internal server error
      const brokenRes = await request(httpServer)
        .get('/items/broken')
        .expect(500);
      expect(brokenRes.body).toEqual({
        statusCode: 500,
        message: 'Internal server error',
      });

      // Thrown HttpException (404) coexists cleanly with stacked 200 + 404 @ZodResponse
      await request(httpServer).get('/items/missing').expect(404);

      // OpenAPI metadata registered for both 200 and 404
      const validatedOp = document.paths['/items/validated']?.get;
      expect(validatedOp?.responses['200']).toMatchObject({
        description: 'Validated item',
      });
      expect(validatedOp?.responses['404']).toMatchObject({
        description: 'Item not found',
      });
    } finally {
      await app.close();
    }
  });
});
