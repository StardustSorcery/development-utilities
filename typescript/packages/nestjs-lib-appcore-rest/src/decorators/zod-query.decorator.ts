import {Query} from '@nestjs/common';
import {ApiQuery} from '@nestjs/swagger';
import type {ZodType} from 'zod';
import {createZodObjectParamDecorator} from './openapi-param-metadata.js';

/**
 * Options for {@link ZodQuery}.
 */
export interface ZodQueryOptions {
  /** Custom summary `detail` message on validation failure. */
  readonly errorMessage?: string;
}

/**
 * Parameter decorator combining runtime query parameter validation/coercion (`ZodValidationPipe`)
 * with OpenAPI `@ApiQuery` definitions (`io: 'input'`) and `400` RFC 9457 `ValidationProblemDetails` response metadata.
 *
 * Requires a Zod object schema (`z.object({...})`); throws a {@link TypeError} at startup otherwise.
 */
export function ZodQuery(
  schema: ZodType,
  options?: ZodQueryOptions,
): ParameterDecorator {
  return createZodObjectParamDecorator({
    decoratorName: '@ZodQuery',
    forceRequired: false,
    schema,
    errorMessage: options?.errorMessage,
    createRouteDecorator: pipe => Query(pipe),
    createApiDecorator: param =>
      ApiQuery({
        name: param.name,
        required: param.required,
        ...(param.description !== undefined
          ? {description: param.description}
          : {}),
        schema: param.schema,
      }),
  });
}
