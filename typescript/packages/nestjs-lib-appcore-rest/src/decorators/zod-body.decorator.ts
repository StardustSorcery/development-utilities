import {Body} from '@nestjs/common';
import {ApiBody} from '@nestjs/swagger';
import type {ZodType} from 'zod';
import {zodToOpenApiSchema} from '../swagger/zod-openapi.js';
import {ZodValidationPipe} from '../validation/zod-validation.pipe.js';
import {applyOpenApiMetadata} from './openapi-param-metadata.js';

/**
 * {@link ZodBody} のオプション。
 */
export interface ZodBodyOptions {
  /**
   * リクエストボディが必須かどうか。
   *
   * @default true
   */
  readonly required?: boolean;
  /** OpenAPI リクエストボディの説明。 */
  readonly description?: string;
  /** バリデーション失敗時のエラーメッセージ。 */
  readonly errorMessage?: string;
}

/**
 * 単一の Zod スキーマでリクエストボディの実行時検証・パースと OpenAPI 定義（`@ApiBody` および `400 Bad Request` レスポンス）を同時に行うパラメータデコレータ。
 */
export function ZodBody(
  schema: ZodType,
  options?: ZodBodyOptions,
): ParameterDecorator {
  const bodyDecorator = Body(
    new ZodValidationPipe(schema, options?.errorMessage),
  );
  const apiBodyDecorator = ApiBody({
    required: options?.required ?? true,
    ...(options?.description !== undefined
      ? {description: options.description}
      : {}),
    schema: zodToOpenApiSchema(schema, {io: 'input'}),
  });

  return (target, propertyKey, parameterIndex) => {
    bodyDecorator(target, propertyKey, parameterIndex);
    applyOpenApiMetadata(target, propertyKey, [apiBodyDecorator]);
  };
}
