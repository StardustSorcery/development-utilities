import {Controller, Get} from '@nestjs/common';
import {Test} from '@nestjs/testing';
import request from 'supertest';
import {describe, expect, it} from 'vitest';
import {getClaimedExpressMountPaths} from '../internal/express-mount.js';
import {getOpenApiDocument, setupSwagger} from './setup-swagger.js';

@Controller('ping')
class PingController {
  @Get()
  ping() {
    return {ok: true};
  }
}

describe('swagger/setup-swagger', () => {
  it('normalizes trailing-slash paths, claims Express mount paths, attaches getOpenApiDocument, and mounts Swagger UI + JSON', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PingController],
    }).compile();

    const app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    const document = setupSwagger(app, {
      title: 'Ping API',
      description: 'Health check sample',
      version: '2.0.0',
      path: '  /docs/  ',
      configureDocument: builder => builder.addBearerAuth(),
    });
    await app.init();

    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    try {
      expect(getOpenApiDocument(app)).toBe(document);
      const expressInstance: unknown = app.getHttpAdapter().getInstance();
      expect([...getClaimedExpressMountPaths(expressInstance)]).toEqual(
        expect.arrayContaining(['/docs', '/docs-json']),
      );

      // Duplicate mount on same Express instance throws collision error
      expect(() =>
        setupSwagger(app, {title: 'Collision API', path: '/docs'}),
      ).toThrow(/is already mounted by setupSwagger/);

      expect(document.info).toMatchObject({
        title: 'Ping API',
        version: '2.0.0',
      });
      expect(document.paths['/api/ping']).toBeDefined();
      expect(document.components?.securitySchemes?.bearer).toBeDefined();
      expect(document.components?.schemas?.ProblemDetails).toBeDefined();
      expect(
        document.components?.schemas?.ValidationProblemDetails,
      ).toBeDefined();

      await request(httpServer).get('/docs/').expect(200);
      const res = await request(httpServer).get('/docs-json').expect(200);
      const body = res.body as {info: {title: string}};
      expect(body.info.title).toBe('Ping API');
    } finally {
      await app.close();
    }
  });

  it('supports enabled: false (production disablement without claiming Express routes) and rejects invalid or colliding paths', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PingController],
    }).compile();

    const disabledApp = moduleRef.createNestApplication();
    expect(() =>
      setupSwagger(disabledApp, {title: 'Invalid Root', path: '/'}),
    ).toThrow(RangeError);
    expect(() =>
      setupSwagger(disabledApp, {title: 'Wildcard', path: '/docs/*'}),
    ).toThrow(RangeError);
    expect(() =>
      setupSwagger(disabledApp, {
        title: 'Colliding Paths',
        path: '/docs',
        jsonDocumentUrl: '/docs',
      }),
    ).toThrow(RangeError);

    const disabledDoc = setupSwagger(disabledApp, {
      title: 'Prod API',
      enabled: false,
    });
    await disabledApp.init();
    try {
      expect(getOpenApiDocument(disabledApp)).toBe(disabledDoc);
      expect(disabledDoc.components?.schemas?.ProblemDetails).toBeDefined();
      const expressInstance: unknown = disabledApp
        .getHttpAdapter()
        .getInstance();
      expect([...getClaimedExpressMountPaths(expressInstance)]).toEqual([]);

      const server = disabledApp.getHttpServer() as Parameters<
        typeof request
      >[0];
      await request(server).get('/docs/').expect(404);
      await request(server).get('/docs-json').expect(404);
    } finally {
      await disabledApp.close();
    }
  });
});
