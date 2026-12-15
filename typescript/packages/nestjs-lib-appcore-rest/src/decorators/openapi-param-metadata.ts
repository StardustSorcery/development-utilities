import {HttpStatus} from '@nestjs/common';
import {ApiResponse} from '@nestjs/swagger';
import type {ZodType} from 'zod';
import {
  validationErrorOpenApiSchema,
  zodToOpenApiSchema,
  type OpenApiSchemaObject,
} from '../swagger/zod-openapi.js';

const methodsWithValidationResponse = new WeakSet<object>();

/**
 * オブジェクト型 Zod スキーマから抽出した単一パラメータの OpenAPI 定義情報。
 */
export interface ExtractedParameterSchema {
  /** パラメータ名。 */
  readonly name: string;
  /** 必須パラメータかどうか。 */
  readonly required: boolean;
  /** OpenAPI パラメータの説明（Zod の `.describe(...)` 由来）。 */
  readonly description?: string;
  /** パラメータ値の OpenAPI スキーマ。 */
  readonly schema: OpenApiSchemaObject;
}

/**
 * オブジェクト型 Zod スキーマの各プロパティを OpenAPI パラメータ定義用に変換する。
 * `forceRequired` が `true` の場合（パスパラメータ用）、スキーマ上の optional 指定に関わらず `required: true` とする。
 */
export function extractObjectParameterSchemas(
  schema: ZodType,
  forceRequired: boolean,
): ExtractedParameterSchema[] {
  const openApiSchema = zodToOpenApiSchema(schema, {io: 'input'}) as Record<
    string,
    unknown
  >;
  const properties = openApiSchema.properties;
  if (typeof properties !== 'object' || properties === null) {
    return [];
  }

  const requiredSet = new Set(
    Array.isArray(openApiSchema.required)
      ? openApiSchema.required.filter(
          (item): item is string => typeof item === 'string',
        )
      : [],
  );

  return Object.entries(properties as Record<string, unknown>).map(
    ([name, rawProp]) => {
      const propRecord =
        typeof rawProp === 'object' && rawProp !== null
          ? (rawProp as Record<string, unknown>)
          : {};
      const {description, ...restSchema} = propRecord;

      return {
        name,
        required: forceRequired || requiredSet.has(name),
        ...(typeof description === 'string' ? {description} : {}),
        schema: restSchema,
      };
    },
  );
}

/**
 * パラメータデコレータ内から対象メソッドへ OpenAPI メソッドデコレータと 400 レスポンス定義を適用する。
 */
export function applyOpenApiMetadata(
  target: object,
  propertyKey: string | symbol | undefined,
  decorators: readonly MethodDecorator[],
): void {
  if (propertyKey === undefined) {
    return;
  }
  // @nestjs/swagger の ApiBody / ApiQuery / ApiParam / ApiResponse は MethodDecorator のため、
  // プロトタイプから対象メソッドの PropertyDescriptor を取得して委譲する。
  const descriptor = Object.getOwnPropertyDescriptor(target, propertyKey);
  if (!descriptor || typeof descriptor.value !== 'function') {
    return;
  }

  for (const decorator of decorators) {
    decorator(target, propertyKey, descriptor);
  }

  // @nestjs/swagger の ApiResponse は同一ステータスに対して複数回呼ぶと description を "\n\n" で連結するため、
  // @ZodParams / @ZodQuery / @ZodBody を併用してもメソッドごとに 1 回だけ登録する。
  const methodFn = descriptor.value as object;
  if (!methodsWithValidationResponse.has(methodFn)) {
    methodsWithValidationResponse.add(methodFn);
    ApiResponse({
      status: HttpStatus.BAD_REQUEST,
      description: 'Validation failed',
      schema: validationErrorOpenApiSchema,
    })(target, propertyKey, descriptor);
  }
}
