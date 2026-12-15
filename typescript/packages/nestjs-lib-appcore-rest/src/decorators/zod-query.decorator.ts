import {Query} from '@nestjs/common';
import {ApiQuery} from '@nestjs/swagger';
import type {ZodType} from 'zod';
import {ZodValidationPipe} from '../validation/zod-validation.pipe.js';
import {
  applyOpenApiMetadata,
  extractObjectParameterSchemas,
} from './openapi-param-metadata.js';

/**
 * {@link ZodQuery} のオプション。
 */
export interface ZodQueryOptions {
  /** バリデーション失敗時のエラーメッセージ。 */
  readonly errorMessage?: string;
}

/**
 * オブジェクト型 Zod スキーマ（`z.object({...})`）でクエリパラメータの実行時検証・パースと OpenAPI 定義（各プロパティの `@ApiQuery` および `400 Bad Request` レスポンス）を同時に行うパラメータデコレータ。
 */
export function ZodQuery(
  schema: ZodType,
  options?: ZodQueryOptions,
): ParameterDecorator {
  const queryDecorator = Query(
    new ZodValidationPipe(schema, options?.errorMessage),
  );
  const apiQueryDecorators = extractObjectParameterSchemas(schema, false).map(
    param =>
      ApiQuery({
        name: param.name,
        required: param.required,
        ...(param.description !== undefined
          ? {description: param.description}
          : {}),
        schema: param.schema,
      }),
  );

  return (target, propertyKey, parameterIndex) => {
    queryDecorator(target, propertyKey, parameterIndex);
    applyOpenApiMetadata(target, propertyKey, apiQueryDecorators);
  };
}
