import type {INestApplication} from '@nestjs/common';
import type {OpenAPIObject} from '@nestjs/swagger';
import {setupSwagger} from '@stardustsorcery/nestjs-lib-appcore-rest';

export function setupExampleApi(app: INestApplication): OpenAPIObject {
  app.setGlobalPrefix('api');

  return setupSwagger(app, {
    title: 'Example API',
    description:
      'Reference NestJS REST + tRPC API built on @stardustsorcery packages',
    version: '1.0.0',
    path: 'docs',
    configureDocument: builder =>
      builder.addTag('Tasks', 'Task CRUD endpoints').addBearerAuth(),
  });
}
