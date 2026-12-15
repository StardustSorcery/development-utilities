import 'reflect-metadata';
import {Controller, Get} from '@nestjs/common';
import {Test} from '@nestjs/testing';
import request from 'supertest';
import {setupSwagger} from './setup-swagger.js';

@Controller('ping')
class PingController {
  @Get()
  ping() {
    return {ok: true};
  }
}

describe('swagger/setup-swagger', () => {
  it('mounts OpenAPI JSON document and applies configureDocument customizations', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PingController],
    }).compile();

    const app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    const document = setupSwagger(app, {
      title: 'Ping API',
      description: 'Health check sample',
      version: '2.0.0',
      path: 'docs',
      configureDocument: builder => builder.addBearerAuth(),
    });
    await app.init();

    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    try {
      expect(document.info).toMatchObject({
        title: 'Ping API',
        version: '2.0.0',
      });
      expect(document.paths['/api/ping']).toBeDefined();
      expect(document.components?.securitySchemes?.bearer).toBeDefined();

      const res = await request(httpServer).get('/docs-json').expect(200);
      const body = res.body as {info: {title: string}};
      expect(body.info.title).toBe('Ping API');
    } finally {
      await app.close();
    }
  });
});
