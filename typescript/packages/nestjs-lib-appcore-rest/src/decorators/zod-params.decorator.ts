import {Param} from '@nestjs/common';
import {ApiParam} from '@nestjs/swagger';
import type {ZodType} from 'zod';
import {createZodObjectParamDecorator} from './openapi-param-metadata.js';

/**
 * Options for {@link ZodParams}.
 */
export interface ZodParamsOptions {
  /** Custom summary `detail` message on validation failure. */
  readonly errorMessage?: string;
}

/**
 * Parameter decorator combining runtime route parameter validation/parsing (`ZodValidationPipe`)
 * with OpenAPI `@ApiParam` definitions and `400` RFC 9457 `ValidationProblemDetails` response metadata.
 *
 * Requires a Zod object schema (`z.object({...})`); throws a {@link TypeError} at startup otherwise.
 */
export function ZodParams(
  schema: ZodType,
  options?: ZodParamsOptions,
): ParameterDecorator {
  return createZodObjectParamDecorator({
    decoratorName: '@ZodParams',
    forceRequired: true,
    schema,
    errorMessage: options?.errorMessage,
    createRouteDecorator: pipe => Param(pipe),
    createApiDecorator: param =>
      ApiParam({
        name: param.name,
        required: true,
        ...(param.description !== undefined
          ? {description: param.description}
          : {}),
        schema: param.schema,
      }),
  });
}
