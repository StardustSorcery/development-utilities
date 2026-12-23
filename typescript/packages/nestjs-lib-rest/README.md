# `@stardustsorcery/nestjs-lib-rest`

Clean Architecture 準拠の 5 カテゴリ（4 レイヤー）命名体系の **L3b `{framework}-lib-{stack}`** に位置づく、**`@stardustsorcery/nestjs-lib-appcore` への依存ゼロ**の NestJS REST API プレゼンテーション基盤パッケージです。

RFC 9457 Problem Details（`application/problem+json`）による標準化された例外ハンドリング、マルチプロトコル（tRPC・ヘルスプローブ・Kafka / RPC / WebSocket 等）との完全自動分離、および Zod v4 スキーマを Single Source of Truth としたリクエスト／レスポンス検証と OpenAPI 3.0 / Swagger ドキュメント生成を提供します。

## 責務と境界（やること・やらないこと）

- **やること**:
  - **RFC 9457 Problem Details 例外フィルタ（`RestModule`, `ProblemDetailsExceptionFilter`）**: `@stardustsorcery/lib-common` の `BaseError` 階層、`ZodValidationException`、NestJS `HttpException`（`class-validator` 配列メッセージを含む）、Express `body-parser` エラー、および未捕捉例外を `application/problem+json; charset=utf-8` へ統一変換します。`5xx` 応答時の内部メッセージ・スタックトレース秘匿、`instance` や自動 404 メッセージからのクエリ文字列除去、`Retry-After` やコントローラ側設定ヘッダの保持、`@stardustsorcery/nestjs-lib-common` の `getRequestId()`（スタンドアロン時は `req.headers['x-request-id']` フォールバック）連携、および `@Optional() @Inject(LOGGER_TOKEN)` への構造化 `5xx` エラーログ出力を自動で行います。
  - **マルチスタック／ハイブリッドアプリ安全分離**:
    - **`host.getType() !== 'http'` ガード**: Kafka / Microservices（`'rpc'`）や WebSocket（`'ws'`）など非 HTTP コンテキストの例外には一切介入せずそのまま通過させます。
    - **Express マウントパスレジストリによる動的除外**: ハードコードされた除外パスを持たず、同一 Express インスタンス上の `Symbol.for('@stardustsorcery/nestjs-express-mounts')` に登録された他スタックのパス（`TrpcModule` の `/trpc` やカスタム `/rpc`、`HealthModule` の `/livez`・`/readyz`・`/startupz`、`setupSwagger` の `/docs`・`/docs-json` 等）＋任意の `RestOptions.excludePaths`、および構造的 `503` ヘルスチェック応答を自動的に `BaseExceptionFilter` へ委譲します。
  - **Zod v4 入出力検証・OpenAPI 3.0 一元化（`@ZodBody`, `@ZodQuery`, `@ZodParams`, `@ZodResponse`, `@ApiProblemResponse`, `setupSwagger`, `getOpenApiDocument`）**: DTO クラスの二重定義なしに実行時パース・未知フィールド除去・OpenAPI スキーマ生成を行います。
- **やらないこと**:
  - `@stardustsorcery/nestjs-lib-appcore` への依存（`AppCoreModule` なしの最小 NestJS HTTP アプリでも単体動作します）。
  - `@stardustsorcery/lib-common` シンボルの再エクスポート（`export *` 禁止）。
  - プロトコル非依存のヘルスプローブ・ライフサイクル管理（`@stardustsorcery/nestjs-lib-appcore` の責務）。

## インストール

```bash
pnpm add @stardustsorcery/nestjs-lib-rest @stardustsorcery/nestjs-lib-common @stardustsorcery/lib-common @nestjs/swagger zod
```

Peer dependencies: `@stardustsorcery/lib-common`（`^1.0.0`）, `@stardustsorcery/nestjs-lib-common`（`^1.0.0`）, `@nestjs/common`（`^11.0.0 || ^12.0.0`）, `@nestjs/core`（`^11.0.0 || ^12.0.0`）, `@nestjs/swagger`（`^11.0.0 || ^12.0.0`）, `reflect-metadata`（`^0.2.0`）, `rxjs`（`^7.1.0`）, `zod`（`^4.0.0`）

## 使い方

### 1. モジュール登録と Swagger セットアップ（`AppCoreModule` / `startNestApp` との組み合わせ例）

```ts
import {Module} from '@nestjs/common';
import {AppCoreModule, startNestApp} from '@stardustsorcery/nestjs-lib-appcore';
import {RestModule, setupSwagger} from '@stardustsorcery/nestjs-lib-rest';

@Module({
  imports: [
    AppCoreModule.forRoot({
      serviceName: 'example-api',
      globalPrefix: 'api',
      beforeInit: app => {
        setupSwagger(app, {
          title: 'Example API',
          version: '1.0.0',
          path: '/docs', // UI: /docs, JSON: /docs-json（Express マウントレジストリへ自動登録）
          enabled: process.env.NODE_ENV !== 'production',
          configureDocument: builder => builder.addBearerAuth(),
        });
      },
    }),
    RestModule.forRoot({
      // 省略時は RFC 9457 既定の "about:blank"
      typeBaseUri: 'https://api.example.com/problems',
    }),
  ],
})
export class AppModule {}

// main.ts
void startNestApp(AppModule);
```

### 2. コントローラ実装（手動 `try/catch` 不要・Zod Single Source of Truth）

- `@ZodBody` / `@ZodQuery` / `@ZodParams`: `ZodValidationPipe` による入力パース（`io: 'input'`）と、`400` `application/problem+json`（`ValidationProblemDetails`）レスポンス定義を同時登録します。`@ZodQuery` / `@ZodParams` にオブジェクト型以外のスキーマを渡した場合は起動時に `TypeError` で即時検知します。
- `@ZodResponse`:
  - 明示的に `2xx` の `status`（例: `status: HttpStatus.CREATED`）を指定すると `@HttpCode(status)` も自動適用されます。
  - `status` を省略した場合（`@ZodResponse({ schema })`）、OpenAPI には `200` を登録しつつ、実行時は任意の `2xx` レスポンスに対してスキーマ検証・未知フィールド除去（情報漏洩防止）を適用します。
  - ボディを持たない `204 No Content` には `@ZodResponse({ status: HttpStatus.NO_CONTENT, description: '...' })`（`schema` 省略）を指定できます。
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
} from '@stardustsorcery/nestjs-lib-rest';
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

| シンボル                                                                | 用途                                                                                                                                                                  |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RestModule` / `REST_MODULE_OPTIONS`                                    | `forRoot` / `forRootAsync` で `ProblemDetailsExceptionFilter` をグローバル `APP_FILTER` 登録する動的モジュール                                                        |
| `RestOptions` / `RestModuleOptions` / `RestModuleAsyncOptions`          | `typeBaseUri`・追加 `excludePaths`・`onError` 等を構成するオプション型                                                                                                |
| `ProblemDetailsExceptionFilter`                                         | `host.getType() !== 'http'` 保護・マウントパスレジストリ動的除外・OTel `LOGGER_TOKEN` 5xx ログ付きの RFC 9457 例外フィルタ                                            |
| `ProblemDetails` / `ValidationProblemDetails`                           | RFC 9457 レスポンス型定義および `buildProblemDetails` / `resolveProblemDetails` / `ERROR_CATEGORY_TO_HTTP_STATUS` 変換ユーティリティ                                  |
| `ZodBody` / `ZodQuery` / `ZodParams`                                    | Zod スキーマから入力検証と OpenAPI 定義（`io: 'input'`）＋ `400 ValidationProblemDetails` 応答定義を一括付与するパラメータデコレータ                                  |
| `ZodResponse`                                                           | Zod スキーマから OpenAPI 定義（`io: 'output'`）・`2xx` 自動 `@HttpCode`・実行時検証／未知フィールド除去（または `204 No Content` 定義）を付与するメソッドデコレータ   |
| `ApiProblemResponse`                                                    | RFC 9457 `application/problem+json` エラーレスポンスを OpenAPI に登録するデコレータ                                                                                   |
| `ZodValidationPipe` / `ZodValidationException`                          | 入力検証 Pipe と構造化 `400` バリデーション例外                                                                                                                       |
| `ZodResponseInterceptor` / `ZodResponseSerializationException`          | 出力検証・未知フィールド除去 Interceptor と内部契約違反例外（クライアントには `500` として秘匿）                                                                      |
| `setupSwagger` / `getOpenApiDocument` / `zodToOpenApiSchema`            | `ProblemDetails` スキーマ自動登録・Express マウントパス登録・本番無効化（`enabled: false`）対応の Swagger セットアップ、生成ドキュメント取得、Zod -> OpenAPI 3.0 変換 |
| `problemDetailsOpenApiSchema` / `validationProblemDetailsOpenApiSchema` | RFC 9457 OpenAPI 3.0 コンポーネントスキーマ定義                                                                                                                       |
