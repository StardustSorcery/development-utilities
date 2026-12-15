import type {INestApplication} from '@nestjs/common';
import {
  DocumentBuilder,
  SwaggerModule,
  type OpenAPIObject,
} from '@nestjs/swagger';
import {normalizeUrlPath} from '@stardustsorcery/lib-common';
import {registerProblemDetailsOpenApiSchemas} from './zod-openapi.js';

/**
 * Configuration options for {@link setupSwagger}.
 */
export interface SwaggerSetupOptions {
  /** OpenAPI `info.title`. */
  readonly title: string;
  /** OpenAPI `info.description`. */
  readonly description?: string;
  /**
   * OpenAPI `info.version`.
   *
   * @default '1.0.0'
   */
  readonly version?: string;
  /**
   * Mount path for Swagger UI (normalized via `normalizeUrlPath`; must not resolve to `'/'`).
   *
   * @default '/docs'
   */
  readonly path?: string;
  /**
   * Mount path for the raw OpenAPI JSON specification (normalized via `normalizeUrlPath`).
   *
   * @default `${normalizedPath}-json`
   */
  readonly jsonDocumentUrl?: string;
  /**
   * Whether to mount Swagger HTTP endpoints (`path` and `jsonDocumentUrl`) on the NestJS application.
   * Set to `false` in production environments to avoid exposing public OpenAPI endpoints while still
   * building and returning the {@link OpenAPIObject}.
   *
   * @default true
   */
  readonly enabled?: boolean;
  /** Callback to customize `DocumentBuilder` (bearer auth, tags, servers, etc.). */
  readonly configureDocument?: (builder: DocumentBuilder) => void;
}

/**
 * Generates an OpenAPI 3.0 document (auto-registering RFC 9457 `ProblemDetails` component schemas)
 * and optionally mounts Swagger UI and JSON endpoints on `app`.
 *
 * Call after `app.setGlobalPrefix(...)` and `app.enableVersioning(...)`.
 */
export function setupSwagger(
  app: INestApplication,
  options: SwaggerSetupOptions,
): OpenAPIObject {
  const docsPath = normalizeUrlPath(options.path, '/docs');
  if (docsPath === '/') {
    throw new RangeError(
      'Invalid setupSwagger path "/": Swagger UI mount path must not resolve to root "/".',
    );
  }

  const jsonDocumentUrl =
    options.jsonDocumentUrl !== undefined
      ? normalizeUrlPath(options.jsonDocumentUrl)
      : `${docsPath}-json`;

  if (jsonDocumentUrl === docsPath) {
    throw new RangeError(
      `Invalid setupSwagger configuration: path and jsonDocumentUrl must be distinct, but both resolved to "${docsPath}".`,
    );
  }

  let builder = new DocumentBuilder()
    .setTitle(options.title)
    .setVersion(options.version ?? '1.0.0');

  if (options.description) {
    builder = builder.setDescription(options.description);
  }
  if (options.configureDocument) {
    options.configureDocument(builder);
  }

  const document = registerProblemDetailsOpenApiSchemas(
    SwaggerModule.createDocument(app, builder.build()),
  );

  if (options.enabled !== false) {
    SwaggerModule.setup(docsPath, app, document, {
      jsonDocumentUrl,
    });
  }

  return document;
}
