import {Body} from '@nestjs/common';
import {ApiBody} from '@nestjs/swagger';
import type {ZodType} from 'zod';
import {zodToOpenApiSchema} from '../swagger/zod-openapi.js';
import {ZodValidationPipe} from '../validation/zod-validation.pipe.js';
import {applyOpenApiMetadata} from './openapi-param-metadata.js';

/**
 * Options for {@link ZodBody}.
 */
export interface ZodBodyOptions {
  /**
   * Whether the request body is required in OpenAPI metadata.
   *
   * @default true
   */
  readonly required?: boolean;
  /** OpenAPI request body description. */
  readonly description?: string;
  /** Custom summary `detail` message on validation failure. */
  readonly errorMessage?: string;
}

/**
 * Parameter decorator combining runtime request body validation/parsing (`ZodValidationPipe`)
 * with OpenAPI `@ApiBody` (`io: 'input'`) and `400` RFC 9457 `ValidationProblemDetails` response metadata.
 */
export function ZodBody(
  schema: ZodType,
  options?: ZodBodyOptions,
): ParameterDecorator {
  const bodyDecorator = Body(
    new ZodValidationPipe(
      schema,
      options?.errorMessage !== undefined
        ? {errorMessage: options.errorMessage}
        : undefined,
    ),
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
