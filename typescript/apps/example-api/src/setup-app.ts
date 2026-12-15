import type {INestApplication} from '@nestjs/common';
import type {OpenAPIObject} from '@nestjs/swagger';
import {AppCoreLogger} from '@stardustsorcery/nestjs-lib-appcore';
import {setupSwagger} from '@stardustsorcery/nestjs-lib-appcore-rest';

export interface SetupExampleApiOptions {
  /**
   * Whether to mount Swagger UI (`/docs`) and OpenAPI JSON (`/docs-json`) routes.
   *
   * @default true
   */
  readonly swaggerEnabled?: boolean;
  /**
   * Whether to attach correlation-aware `AppCoreLogger` as the active NestJS logger
   * (`false` silences NestJS logger output in quiet test harnesses).
   *
   * @default true
   */
  readonly useAppCoreLogger?: boolean;
}

export function setupExampleApi(
  app: INestApplication,
  options: SetupExampleApiOptions = {},
): OpenAPIObject {
  if (options.useAppCoreLogger === false) {
    app.useLogger(false);
  } else {
    app.useLogger(app.get(AppCoreLogger));
  }

  app.enableShutdownHooks();
  app.setGlobalPrefix('api');

  return setupSwagger(app, {
    title: 'Example API',
    description:
      'Reference NestJS REST + tRPC API built on @stardustsorcery packages',
    version: '1.0.0',
    path: '/docs',
    enabled: options.swaggerEnabled ?? true,
    configureDocument: builder =>
      builder.addTag('Tasks', 'Task CRUD endpoints').addBearerAuth(),
  });
}
