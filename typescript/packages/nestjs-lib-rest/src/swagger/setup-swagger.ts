import type {INestApplication} from '@nestjs/common';
import {
  DocumentBuilder,
  SwaggerModule,
  type OpenAPIObject,
} from '@nestjs/swagger';
import {resolveStaticUrlPath} from '@stardustsorcery/lib-common';
import {claimExpressMountPaths} from '../internal/express-mount.js';
import {registerProblemDetailsOpenApiSchemas} from './zod-openapi.js';

const OPENAPI_DOCUMENT_SYMBOL = Symbol.for(
  '@stardustsorcery/nestjs-lib-rest/openApiDocument',
);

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
   * Static mount path for Swagger UI (must not resolve to `'/'` or contain wildcard/parameter tokens).
   *
   * @default '/docs'
   */
  readonly path?: string;
  /**
   * Static mount path for the raw OpenAPI JSON specification.
   *
   * @default `${normalizedPath}-json`
   */
  readonly jsonDocumentUrl?: string;
  /**
   * Whether to mount Swagger HTTP endpoints (`path` and `jsonDocumentUrl`) on the NestJS application.
   * Set to `false` in production environments to avoid exposing public OpenAPI endpoints while still
   * building, attaching, and returning the {@link OpenAPIObject}.
   *
   * @default true
   */
  readonly enabled?: boolean;
  /** Callback to customize `DocumentBuilder` (bearer auth, tags, servers, etc.). */
  readonly configureDocument?: (builder: DocumentBuilder) => void;
}

/**
 * Generates an OpenAPI 3.0 document (auto-registering RFC 9457 `ProblemDetails` component schemas),
 * attaches it to `app` for retrieval via {@link getOpenApiDocument}, and (when `enabled !== false`)
 * claims `[docsPath, jsonDocumentUrl]` in `Symbol.for('@stardustsorcery/nestjs-express-mounts')` and mounts Swagger UI.
 *
 * Call after `app.setGlobalPrefix(...)` and `app.enableVersioning(...)` (e.g. inside `AppCoreModule.forRoot({ beforeInit })`).
 */
export function setupSwagger(
  app: INestApplication,
  options: SwaggerSetupOptions,
): OpenAPIObject {
  const docsPath = resolveStaticUrlPath(options.path, '/docs', {
    disallowRoot: true,
    label: 'setupSwagger path',
  });

  const jsonDocumentUrl =
    options.jsonDocumentUrl !== undefined
      ? resolveStaticUrlPath(options.jsonDocumentUrl, `${docsPath}-json`, {
          disallowRoot: true,
          label: 'setupSwagger jsonDocumentUrl',
        })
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

  Object.defineProperty(
    app as unknown as Record<symbol, unknown>,
    OPENAPI_DOCUMENT_SYMBOL,
    {
      value: document,
      enumerable: false,
      configurable: true,
    },
  );

  if (options.enabled !== false) {
    const httpAdapter = app.getHttpAdapter() as {
      getType?: () => string;
      getInstance?: () => unknown;
    };
    if (
      typeof httpAdapter.getType === 'function' &&
      httpAdapter.getType() === 'express' &&
      typeof httpAdapter.getInstance === 'function'
    ) {
      const expressApp = httpAdapter.getInstance();
      if (
        (typeof expressApp === 'object' || typeof expressApp === 'function') &&
        expressApp !== null
      ) {
        claimExpressMountPaths(
          expressApp,
          [docsPath, jsonDocumentUrl],
          'setupSwagger',
        );
      }
    }

    SwaggerModule.setup(docsPath, app, document, {
      jsonDocumentUrl,
    });
  }

  return document;
}

/**
 * Retrieves the {@link OpenAPIObject} attached to `app` by {@link setupSwagger}, or `undefined` if `setupSwagger` was not invoked.
 */
export function getOpenApiDocument(
  app: INestApplication,
): OpenAPIObject | undefined {
  return (app as unknown as Record<symbol, unknown>)[
    OPENAPI_DOCUMENT_SYMBOL
  ] as OpenAPIObject | undefined;
}
