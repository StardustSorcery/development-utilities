import type {INestApplication} from '@nestjs/common';
import {
  DocumentBuilder,
  SwaggerModule,
  type OpenAPIObject,
} from '@nestjs/swagger';

/**
 * {@link setupSwagger} の設定オプション。
 */
export interface SwaggerSetupOptions {
  /** OpenAPI `info.title` に設定するタイトル。 */
  readonly title: string;
  /** OpenAPI `info.description` に設定する説明。 */
  readonly description?: string;
  /**
   * OpenAPI `info.version` に設定するバージョン。
   *
   * @default '1.0.0'
   */
  readonly version?: string;
  /**
   * Swagger UI をマウントするパス。
   *
   * @default 'docs'
   */
  readonly path?: string;
  /**
   * OpenAPI JSON を配信するパス。
   *
   * @default `${path}-json`
   */
  readonly jsonDocumentUrl?: string;
  /** 認証・タグ・サーバー等を `DocumentBuilder` に追加するコールバック。 */
  readonly configureDocument?: (builder: DocumentBuilder) => void;
}

/**
 * OpenAPI 3.0 ドキュメントを生成し、Swagger UI と JSON エンドポイントをマウントする。
 * `app.setGlobalPrefix(...)` や `app.enableVersioning(...)` のあとに呼び出すこと。
 */
export function setupSwagger(
  app: INestApplication,
  options: SwaggerSetupOptions,
): OpenAPIObject {
  let builder = new DocumentBuilder()
    .setTitle(options.title)
    .setVersion(options.version ?? '1.0.0');

  if (options.description) {
    builder = builder.setDescription(options.description);
  }
  if (options.configureDocument) {
    options.configureDocument(builder);
  }

  const document = SwaggerModule.createDocument(app, builder.build());
  const docsPath = options.path ?? 'docs';
  const jsonDocumentUrl = options.jsonDocumentUrl ?? `${docsPath}-json`;

  SwaggerModule.setup(docsPath, app, document, {
    jsonDocumentUrl,
  });

  return document;
}
