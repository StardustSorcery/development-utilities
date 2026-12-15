import 'reflect-metadata';
import {Controller, Get} from '@nestjs/common';
import {Test} from '@nestjs/testing';
import request from 'supertest';
import {z} from 'zod';
import {setupSwagger} from '../swagger/setup-swagger.js';
import {ZodParams} from './zod-params.decorator.js';

const itemParamSchema = z.object({
  id: z.uuid().describe('Item UUID'),
});

@Controller('items')
class ItemsParamsTestController {
  @Get(':id')
  findOne(
    @ZodParams(itemParamSchema) params: z.output<typeof itemParamSchema>,
  ) {
    return {id: params.id};
  }
}

describe('ZodParams decorator', () => {
  it('validates route parameters at runtime and registers OpenAPI path parameters + 400 response', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ItemsParamsTestController],
    }).compile();

    const app = moduleRef.createNestApplication();
    const document = setupSwagger(app, {title: 'ZodParams Spec API'});
    await app.init();
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    try {
      const id = '11111111-1111-4111-8111-111111111111';
      const okRes = await request(httpServer).get(`/items/${id}`).expect(200);
      expect(okRes.body).toEqual({id});

      const badRes = await request(httpServer)
        .get('/items/not-a-uuid')
        .expect(400);
      expect(badRes.body).toMatchObject({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Route parameter validation failed',
      });

      const getOp = document.paths['/items/{id}']?.get;
      expect(getOp?.parameters).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'id',
            in: 'path',
            required: true,
            description: 'Item UUID',
          }),
        ]),
      );
      expect(getOp?.responses['400']).toMatchObject({
        description: 'Validation failed',
      });
    } finally {
      await app.close();
    }
  });
});
