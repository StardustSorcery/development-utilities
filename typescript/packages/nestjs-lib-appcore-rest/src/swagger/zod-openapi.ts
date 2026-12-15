import type {ApiResponseSchemaHost} from '@nestjs/swagger';
import {z, type ZodType} from 'zod';

/**
 * `@nestjs/swagger` の `schema` オプションに渡せる OpenAPI 3.0 SchemaObject 型。
 */
export type OpenApiSchemaObject = ApiResponseSchemaHost['schema'];

/**
 * NestJS 標準の `HttpException` レスポンスを表す OpenAPI スキーマ。
 */
export const httpErrorOpenApiSchema: OpenApiSchemaObject = {
  type: 'object',
  // NestJS の HttpException は `{ cause }` のみを第 2 引数に渡した場合 `error` プロパティを省略するため、
  // 必須フィールドは `statusCode` と `message` のみとする。
  required: ['statusCode', 'message'],
  properties: {
    statusCode: {type: 'integer'},
    error: {type: 'string'},
    message: {type: 'string'},
  },
};

/**
 * {@link ZodValidationPipe} が送出する 400 Bad Request レスポンスを表す OpenAPI スキーマ。
 */
export const validationErrorOpenApiSchema: OpenApiSchemaObject = {
  type: 'object',
  required: ['statusCode', 'error', 'message', 'errors'],
  properties: {
    statusCode: {type: 'integer', example: 400},
    error: {type: 'string', example: 'Bad Request'},
    message: {type: 'string'},
    errors: {
      type: 'array',
      items: {
        type: 'object',
        required: ['message'],
        properties: {
          path: {type: 'string'},
          message: {type: 'string'},
        },
      },
    },
  },
};

/**
 * {@link zodToOpenApiSchema} の変換オプション。
 */
export interface ZodToOpenApiOptions {
  /**
   * 入力側（リクエスト）と出力側（レスポンス）のどちらの型形状を OpenAPI スキーマ化するか。
   *
   * - `'input'`: `.default(...)` 付きフィールドをクライアント送信上の任意項目（`required` 対象外）として出力する。
   * - `'output'`: パース・変換後のレスポンス形状として出力する。
   *
   * @default 'output'
   */
  readonly io?: 'input' | 'output';
}

/**
 * Zod スキーマを OpenAPI 3.0 の `SchemaObject` へ変換する。
 */
export function zodToOpenApiSchema(
  schema: ZodType,
  options?: ZodToOpenApiOptions,
): OpenApiSchemaObject {
  // JSON Schema で表現不能な型（Date 等）が含まれていても起動時に例外落ちしないよう `unrepresentable: 'any'` を指定する。
  const jsonSchema = z.toJSONSchema(schema, {
    target: 'openapi-3.0',
    io: options?.io ?? 'output',
    unrepresentable: 'any',
  }) as Record<string, unknown>;
  // OpenAPI 3.0 の SchemaObject ではトップレベルの `$schema` キーが許容されないため除外する。
  const {$schema: _ignored, ...rest} = jsonSchema;
  return rest;
}
