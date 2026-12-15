import 'reflect-metadata';
import {Controller, Get} from '@nestjs/common';
import {Test} from '@nestjs/testing';
import request from 'supertest';
import {z} from 'zod';
import {setupSwagger} from '../swagger/setup-swagger.js';
import {ZodQuery} from './zod-query.decorator.js';

const searchQuerySchema = z.object({
  q: z.string().min(1).describe('Query string'),
  uppercase: z.enum(['true', 'false']).optional().describe('Uppercase flag'),
});

@Controller('search')
class SearchQueryTestController {
  @Get()
  search(
    @ZodQuery(searchQuerySchema)
    query: z.output<typeof searchQuerySchema>,
  ) {
    const result = query.uppercase === 'true' ? query.q.toUpperCase() : query.q;
    return {result};
  }
}

describe('ZodQuery decorator', () => {
  it('validates query parameters at runtime and registers OpenAPI query parameters + 400 response', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [SearchQueryTestController],
    }).compile();

    const app = moduleRef.createNestApplication();
    const document = setupSwagger(app, {title: 'ZodQuery Spec API'});
    await app.init();
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    try {
      const okRes = await request(httpServer)
        .get('/search?q=hello&uppercase=true')
        .expect(200);
      expect(okRes.body).toEqual({result: 'HELLO'});

      const badRes = await request(httpServer)
        .get('/search?q=hello&uppercase=invalid')
        .expect(400);
      expect(badRes.body).toMatchObject({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Query parameter validation failed',
      });

      const getOp = document.paths['/search']?.get;
      expect(getOp?.parameters).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'q',
            in: 'query',
            required: true,
            description: 'Query string',
          }),
          expect.objectContaining({
            name: 'uppercase',
            in: 'query',
            required: false,
            description: 'Uppercase flag',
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
