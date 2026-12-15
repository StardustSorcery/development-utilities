import {Param} from '@nestjs/common';
import {ApiParam} from '@nestjs/swagger';
import type {ZodType} from 'zod';
import {ZodValidationPipe} from '../validation/zod-validation.pipe.js';
import {
  applyOpenApiMetadata,
  extractObjectParameterSchemas,
} from './openapi-param-metadata.js';

/**
 * {@link ZodParams} のオプション。
 */
export interface ZodParamsOptions {
  /** バリデーション失敗時のエラーメッセージ。 */
  readonly errorMessage?: string;
}

/**
 * オブジェクト型 Zod スキーマ（`z.object({...})`）でパスパラメータの実行時検証・パースと OpenAPI 定義（各プロパティの `@ApiParam` および `400 Bad Request` レスポンス）を同時に行うパラメータデコレータ。
 */
export function ZodParams(
  schema: ZodType,
  options?: ZodParamsOptions,
): ParameterDecorator {
  const paramDecorator = Param(
    new ZodValidationPipe(schema, options?.errorMessage),
  );
  const apiParamDecorators = extractObjectParameterSchemas(schema, true).map(
    param =>
      ApiParam({
        name: param.name,
        required: true,
        ...(param.description !== undefined
          ? {description: param.description}
          : {}),
        schema: param.schema,
      }),
  );

  return (target, propertyKey, parameterIndex) => {
    paramDecorator(target, propertyKey, parameterIndex);
    applyOpenApiMetadata(target, propertyKey, apiParamDecorators);
  };
}
