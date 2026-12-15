# `@stardustsorcery/nestjs-lib-appcore-rest`

Zod v4 スキーマを Single Source of Truth として、NestJS REST コントローラの実行時バリデーション・レスポンス整形と OpenAPI 3.0 / Swagger ドキュメント生成を一元化するパッケージです。DTO クラスの二重定義は不要です。

## インストール

```bash
pnpm add @stardustsorcery/nestjs-lib-appcore-rest
```

Peer dependencies: `@nestjs/common`（`^11 || ^12`）, `@nestjs/swagger`（`^11 || ^12`）, `rxjs`（`^7.1`）, `zod`（`^4`）

## 提供機能

### Zod デコレータ・パイプ・インターセプタ

- **入力デコレータ（`@ZodBody`, `@ZodQuery`, `@ZodParams`）**: 単一の Zod スキーマから、`ZodValidationPipe` による実行時の検証・パースと、OpenAPI パラメータ／リクエストボディ定義（`io: 'input'` 変換により `.default(...)` 付き項目は任意扱い）および `400 Bad Request` レスポンス定義の登録を同時に行います（Zod の `.describe('...')` も OpenAPI の `description` に反映されます）。
- **レスポンスデコレータ（`@ZodResponse`）**: Zod スキーマから OpenAPI のレスポンス定義（`io: 'output'` 変換）を登録するとともに、デフォルト（`validate: true`）で通常戻り値に対して `ZodResponseInterceptor` による実行時検証・整形（未知フィールドの除去等、不整合時は 500 応答）を行います。パフォーマンスを優先して実行時パースを省略したい場合や、例外送出（`throw new NotFoundException(...)` 等で Interceptor を経由しないエラー応答）の OpenAPI 定義のみを行いたい場合は `validate: false` を指定できます。また 2xx ステータス指定時はコントローラメソッドの戻り値型もコンパイル時に検査されます（実行時のステータス変更自体は `@HttpCode` 等を使用します）。

```ts
import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Post,
} from '@nestjs/common';
import {ApiOperation, ApiTags} from '@nestjs/swagger';
import {
  ZodBody,
  ZodParams,
  ZodQuery,
  ZodResponse,
} from '@stardustsorcery/nestjs-lib-appcore-rest';
import {z} from 'zod';

const itemIdParamSchema = z.object({
  id: z.uuid().describe('Item UUID'),
});
const listItemsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
const createItemSchema = z.object({
  name: z.string().trim().min(1).max(120),
});
const itemSchema = z.object({
  id: z.uuid(),
  name: z.string(),
});
const errorSchema = z.object({
  statusCode: z.number().int(),
  error: z.string().optional(),
  message: z.string(),
});

@ApiTags('Items')
@Controller('items')
export class ItemsController {
  @Get()
  @ApiOperation({summary: 'List items'})
  @ZodResponse({
    status: HttpStatus.OK,
    schema: z.array(itemSchema),
    validate: false, // 大量件数等で実行時パースを省略したい場合
  })
  list(
    @ZodQuery(listItemsQuerySchema)
    query: z.output<typeof listItemsQuerySchema>,
  ) {
    return [
      {
        id: '11111111-1111-4111-8111-111111111111',
        name: `limit=${String(query.limit)}`,
      },
    ];
  }

  @Get(':id')
  @ApiOperation({summary: 'Get an item by ID'})
  @ZodResponse({status: HttpStatus.OK, schema: itemSchema})
  @ZodResponse({
    status: HttpStatus.NOT_FOUND,
    schema: errorSchema,
    description: 'Item not found',
    validate: false,
  })
  findOne(
    @ZodParams(itemIdParamSchema) params: z.output<typeof itemIdParamSchema>,
  ) {
    if (params.id === '00000000-0000-4000-8000-000000000000') {
      throw new NotFoundException('Item not found');
    }
    return {id: params.id, name: 'Sample'};
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({summary: 'Create an item'})
  @ZodResponse({status: HttpStatus.CREATED, schema: itemSchema})
  create(@ZodBody(createItemSchema) body: z.output<typeof createItemSchema>) {
    return {id: '11111111-1111-4111-8111-111111111111', name: body.name};
  }
}
```

### Swagger セットアップ（`setupSwagger`）

```ts
import {setupSwagger} from '@stardustsorcery/nestjs-lib-appcore-rest';

app.setGlobalPrefix('api');

setupSwagger(app, {
  title: 'Example API',
  version: '1.0.0',
  path: 'docs', // UI: /docs、JSON: /docs-json
  configureDocument: builder => builder.addBearerAuth(),
});
```

### エクスポート一覧

| シンボル                                                             | 用途                                                                                                       |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `ZodBody` / `ZodBodyOptions`                                         | Zod スキーマからリクエストボディの実行時検証と OpenAPI 定義（`io: 'input'`）＋400 レスポンス定義を同時付与 |
| `ZodQuery` / `ZodQueryOptions`                                       | オブジェクト型 Zod スキーマからクエリパラメータの実行時検証と OpenAPI 定義＋400 レスポンス定義を同時付与   |
| `ZodParams` / `ZodParamsOptions`                                     | オブジェクト型 Zod スキーマからパスパラメータの実行時検証と OpenAPI 定義＋400 レスポンス定義を同時付与     |
| `ZodResponse` / `ZodResponseOptions` / `ZodResponseDecorator`        | Zod スキーマから OpenAPI レスポンス定義と実行時レスポンス検証・整形（`validate: false` で無効化可）を付与  |
| `ZodValidationPipe` / `ValidationErrorIssue`                         | Zod スキーマで入力を検証・変換し、失敗時に `BadRequestException` を送出する Pipe                           |
| `ZodResponseInterceptor`                                             | 指定ステータスのレスポンス値を Zod スキーマで検証・整形する Interceptor                                    |
| `setupSwagger` / `SwaggerSetupOptions`                               | OpenAPI 3.0 ドキュメント生成と Swagger UI / JSON エンドポイントのマウント                                  |
| `zodToOpenApiSchema` / `ZodToOpenApiOptions` / `OpenApiSchemaObject` | Zod スキーマから OpenAPI 3.0 `SchemaObject` への変換関数（`{ io: 'input' \| 'output' }` の明示指定が必須） |
| `httpErrorOpenApiSchema`                                             | NestJS 標準 `HttpException` レスポンス用 OpenAPI スキーマ                                                  |
| `validationErrorOpenApiSchema`                                       | バリデーション失敗（400）レスポンス用 OpenAPI スキーマ                                                     |
