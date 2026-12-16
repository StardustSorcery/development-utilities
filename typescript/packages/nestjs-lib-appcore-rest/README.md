# `@stardustsorcery/nestjs-lib-appcore-rest`

NestJS REST API 基盤パッケージです。RFC 9457 Problem Details（`application/problem+json`）による標準化された例外ハンドリングと、Zod v4 スキーマを Single Source of Truth としたリクエスト／レスポンス検証および OpenAPI 3.0 / Swagger ドキュメント生成を提供します。

## 責務と境界（やること・やらないこと）

- **やること**:
  - **RFC 9457 Problem Details 例外フィルタ（`AppCoreRestModule`, `ProblemDetailsExceptionFilter`）**: `@stardustsorcery/lib-common` の `BaseError` 階層、`ZodValidationException`、NestJS `HttpException`（`class-validator` 配列メッセージを含む）、Express `body-parser` エラー、および未捕捉例外を `application/problem+json; charset=utf-8` へ統一変換します。`5xx` 応答時の内部メッセージ・スタックトレース秘匿、`instance` や自動 404 メッセージからのクエリ文字列除去、`Retry-After` やコントローラ側設定ヘッダ（`WWW-Authenticate` 等）の保持、`@stardustsorcery/nestjs-lib-appcore` の `RequestContextService`（`X-Request-Id`）との相関 ID 連携を自動で行います。
  - **非 REST ルートとの安全な共存**: 同一 Express インスタンス上の `/trpc` や Kubernetes プローブ（`/livez`, `/readyz`, `/startupz`）、非 HTTP コンテキスト（`ws` / `rpc`）、および `@nestjs/terminus` の `503 HealthCheckResult` JSON 応答を上書きせず NestJS 標準の `BaseExceptionFilter` へ委譲します。
  - **Zod 入出力検証・OpenAPI 3.0 一元化（`@ZodBody`, `@ZodQuery`, `@ZodParams`, `@ZodResponse`, `@ApiProblemResponse`, `setupSwagger`）**: DTO クラスの二重定義なしに実行時パース・未知フィールド除去・OpenAPI スキーマ生成を行います。
- **やらないこと**:
  - ビジネスドメイン固有のエラー定義（ドメイン層・ユースケース層では `@stardustsorcery/lib-common` の `ConflictError` や `ResourceNotFoundError` 等を継承して送出するだけで、コントローラ内の手動 `try/catch` 変換は不要です）。
  - プロトコル非依存のヘルスプローブやプロセス全体の `AsyncLocalStorage` 相関コンテキスト管理（`@stardustsorcery/nestjs-lib-appcore` の責務）。

## インストール

```bash
pnpm add @stardustsorcery/nestjs-lib-appcore-rest @stardustsorcery/nestjs-lib-appcore @stardustsorcery/lib-common
```

Peer dependencies: `@stardustsorcery/nestjs-lib-appcore`（`^1.0.0`）, `@stardustsorcery/lib-common`（`^1.0.0`）, `@nestjs/common`（`^11.0.0 || ^12.0.0`）, `@nestjs/core`（`^11.0.0 || ^12.0.0`）, `@nestjs/swagger`（`^11.0.0 || ^12.0.0`）, `reflect-metadata`（`^0.2.0`）, `rxjs`（`^7.1.0`）, `zod`（`^4.0.0`）

> コントローラやユースケース層で `ResourceNotFoundError` / `ConflictError` 等のセマンティック例外を送出する場合は、所有元である [`@stardustsorcery/lib-common`](../lib-common/README.md) から直接 import してください。

## 使い方

### 1. モジュール登録と Swagger セットアップ

```ts
import {Module} from '@nestjs/common';
import {NestFactory} from '@nestjs/core';
import {AppCoreModule} from '@stardustsorcery/nestjs-lib-appcore';
import {
  AppCoreRestModule,
  setupSwagger,
} from '@stardustsorcery/nestjs-lib-appcore-rest';

@Module({
  imports: [
    AppCoreModule.forRoot(),
    AppCoreRestModule.forRoot({
      // 省略時は RFC 9457 既定の "about:blank"
      typeBaseUri: 'https://api.example.com/problems',
    }),
  ],
})
export class AppModule {}

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');

  setupSwagger(app, {
    title: 'Example API',
    version: '1.0.0',
    path: '/docs', // UI: /docs, JSON: /docs-json
    enabled: process.env.NODE_ENV !== 'production',
    configureDocument: builder => builder.addBearerAuth(),
  });

  await app.listen(3000);
}
```

### 2. コントローラ実装（手動 `try/catch` 不要・Zod Single Source of Truth）

- `@ZodBody` / `@ZodQuery` / `@ZodParams`: `ZodValidationPipe` による入力パース（`io: 'input'`）と、`400` `application/problem+json`（`ValidationProblemDetails`）レスポンス定義を同時登録します。`@ZodQuery` / `@ZodParams` にオブジェクト型以外のスキーマを渡した場合は起動時に `TypeError` で即時検知します。
- `@ZodResponse`:
  - 明示的に `2xx` の `status`（例: `status: HttpStatus.CREATED` や `HttpStatus.ACCEPTED`）を指定すると `@HttpCode(status)` も自動適用され、実行時ステータスと OpenAPI 定義の乖離やフィールド除去漏れを防ぎます。
  - `status` を省略した場合（`@ZodResponse({ schema })`）、OpenAPI には `200` を登録しつつ、実行時は `@Post()` の `201` を含む任意の `2xx` レスポンスに対してスキーマ検証・未知フィールド除去（情報漏洩防止）を適用します。
  - ボディを持たない `204 No Content` には `@ZodResponse({ status: HttpStatus.NO_CONTENT, description: '...' })`（`schema` 省略）を指定でき、`void` 戻り値型検査・`@HttpCode(204)`・`content` なしの OpenAPI 定義を一括適用します。
- `@ApiProblemResponse`: `404` / `409` / `401` 等の RFC 9457 `application/problem+json` エラー応答を共通 `ProblemDetails` コンポーネント参照として OpenAPI に登録します。

```ts
import {Controller, Delete, Get, HttpStatus, Post} from '@nestjs/common';
import {ApiOperation, ApiTags} from '@nestjs/swagger';
import {ResourceNotFoundError} from '@stardustsorcery/lib-common';
import {
  ApiProblemResponse,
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

@ApiTags('Items')
@Controller('items')
export class ItemsController {
  @Get()
  @ApiOperation({summary: 'List items'})
  @ZodResponse({
    status: HttpStatus.OK,
    schema: z.array(itemSchema),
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
  @ApiProblemResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Item not found',
  })
  findOne(
    @ZodParams(itemIdParamSchema) params: z.output<typeof itemIdParamSchema>,
  ) {
    if (params.id === '00000000-0000-4000-8000-000000000000') {
      // ProblemDetailsExceptionFilter が自動的に 404 application/problem+json へ変換
      throw new ResourceNotFoundError('Item', params.id);
    }
    return {id: params.id, name: 'Sample'};
  }

  @Post()
  @ApiOperation({summary: 'Create an item'})
  @ZodResponse({status: HttpStatus.CREATED, schema: itemSchema})
  create(@ZodBody(createItemSchema) body: z.output<typeof createItemSchema>) {
    return {id: '11111111-1111-4111-8111-111111111111', name: body.name};
  }

  @Delete(':id')
  @ApiOperation({summary: 'Delete an item'})
  @ZodResponse({status: HttpStatus.NO_CONTENT, description: 'Item deleted'})
  @ApiProblemResponse({status: HttpStatus.NOT_FOUND})
  remove(
    @ZodParams(itemIdParamSchema) _params: z.output<typeof itemIdParamSchema>,
  ): void {
    return;
  }
}
```

## 主要エクスポート一覧

| シンボル                                                                | 用途                                                                                                                                                                          |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AppCoreRestModule`                                                     | `forRoot` / `forRootAsync`（`ConfigurableModuleBuilder` 準拠）で `ProblemDetailsExceptionFilter` をグローバル `APP_FILTER` 登録する動的モジュール                             |
| `ProblemDetailsExceptionFilter`                                         | `BaseError`・`ZodValidationException`・`HttpException`・未知の `500` 例外を RFC 9457 `application/problem+json` に変換する例外フィルタ                                        |
| `ProblemDetails` / `ValidationProblemDetails`                           | RFC 9457 レスポンス型定義および `buildProblemDetails` / `ERROR_CATEGORY_TO_HTTP_STATUS` 変換ユーティリティ                                                                    |
| `ZodBody` / `ZodQuery` / `ZodParams`                                    | Zod スキーマから入力検証と OpenAPI 定義（`io: 'input'`）＋ `400 ValidationProblemDetails` 応答定義を一括付与するパラメータデコレータ                                          |
| `ZodResponse`                                                           | Zod スキーマから OpenAPI 定義（`io: 'output'`）・`2xx` 自動 `@HttpCode`・実行時検証／未知フィールド除去（または `204 No Content` ボディなし定義）を付与するメソッドデコレータ |
| `ApiProblemResponse`                                                    | RFC 9457 `application/problem+json` エラーレスポンスを OpenAPI に登録するデコレータ                                                                                           |
| `ZodValidationPipe` / `ZodValidationException`                          | 入力検証 Pipe と構造化 `400` バリデーション例外                                                                                                                               |
| `ZodResponseInterceptor` / `ZodResponseSerializationException`          | 出力検証・未知フィールド除去 Interceptor と内部契約違反例外（クライアントには `500` として秘匿）                                                                              |
| `setupSwagger` / `zodToOpenApiSchema`                                   | `ProblemDetails` スキーマ自動登録・本番無効化（`enabled: false`）・パス正規化対応の Swagger セットアップと Zod -> OpenAPI 3.0 変換                                            |
| `problemDetailsOpenApiSchema` / `validationProblemDetailsOpenApiSchema` | RFC 9457 OpenAPI 3.0 コンポーネントスキーマ定義                                                                                                                               |
| `ValidationIssue`（型再エクスポート）                                   | `ValidationProblemDetails['errors'][number]` シグネチャ互換用（`1.x` SemVer 維持。新規コードでは `@stardustsorcery/lib-common` からの直接 import を推奨）                     |
