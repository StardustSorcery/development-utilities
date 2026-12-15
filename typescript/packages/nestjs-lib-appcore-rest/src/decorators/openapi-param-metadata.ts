import {HttpStatus} from '@nestjs/common';
import type {ZodType} from 'zod';
import {
  zodToOpenApiSchema,
  type OpenApiSchemaObject,
} from '../swagger/zod-openapi.js';
import {ZodValidationPipe} from '../validation/zod-validation.pipe.js';
import {ApiProblemResponse} from './api-problem-response.decorator.js';

const methodsWithValidationResponse = new WeakSet<object>();

/**
 * OpenAPI metadata extracted for a single property of a Zod object parameter schema.
 */
export interface ExtractedParameterSchema {
  /** Parameter name. */
  readonly name: string;
  /** Whether the parameter is required on the wire. */
  readonly required: boolean;
  /** Optional parameter description derived from Zod `.describe(...)`. */
  readonly description?: string;
  /** OpenAPI 3.0 `SchemaObject` for the parameter value. */
  readonly schema: OpenApiSchemaObject;
}

/**
 * Extracts per-property OpenAPI parameter definitions from a Zod object schema (`io: 'input'`).
 *
 * Throws a {@link TypeError} at startup if `schema` does not produce an object schema with
 * statically extractable `properties`.
 */
export function extractObjectParameterSchemas(
  schema: ZodType,
  forceRequired: boolean,
  decoratorName = 'Parameter decorator',
): ExtractedParameterSchema[] {
  const openApiSchema = zodToOpenApiSchema(schema, {io: 'input'}) as Record<
    string,
    unknown
  >;
  const properties = openApiSchema.properties;
  if (
    openApiSchema.type !== 'object' ||
    typeof properties !== 'object' ||
    properties === null ||
    Array.isArray(properties)
  ) {
    throw new TypeError(
      `${decoratorName} requires a Zod object schema with statically extractable properties (e.g. z.object({...})).`,
    );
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
 * Applies OpenAPI parameter/body method decorators from inside a parameter decorator and registers
 * a deduplicated `400` RFC 9457 `ValidationProblemDetails` response.
 */
export function applyOpenApiMetadata(
  target: object,
  propertyKey: string | symbol | undefined,
  decorators: readonly MethodDecorator[],
): void {
  if (propertyKey === undefined) {
    return;
  }

  const rawDescriptor = Object.getOwnPropertyDescriptor(target, propertyKey);
  if (!rawDescriptor || typeof rawDescriptor.value !== 'function') {
    return;
  }

  let descriptor: PropertyDescriptor = rawDescriptor;

  for (const decorator of decorators) {
    const updated = decorator(target, propertyKey, descriptor) as
      PropertyDescriptor | undefined;
    if (updated !== undefined) {
      descriptor = updated;
    }
  }

  const methodFn = descriptor.value as object;
  if (!methodsWithValidationResponse.has(methodFn)) {
    methodsWithValidationResponse.add(methodFn);
    const updated = ApiProblemResponse({
      status: HttpStatus.BAD_REQUEST,
      description: 'Validation failed',
      validation: true,
    })(target, propertyKey, descriptor) as PropertyDescriptor | undefined;
    if (updated !== undefined) {
      descriptor = updated;
    }
  }

  Object.defineProperty(target, propertyKey, descriptor);
}

/**
 * Shared factory building `@ZodParams` and `@ZodQuery` parameter decorators without duplication.
 */
export function createZodObjectParamDecorator(config: {
  readonly decoratorName: string;
  readonly forceRequired: boolean;
  readonly schema: ZodType;
  readonly errorMessage?: string | undefined;
  readonly createRouteDecorator: (
    pipe: ZodValidationPipe,
  ) => ParameterDecorator;
  readonly createApiDecorator: (
    param: ExtractedParameterSchema,
  ) => MethodDecorator;
}): ParameterDecorator {
  const apiDecorators = extractObjectParameterSchemas(
    config.schema,
    config.forceRequired,
    config.decoratorName,
  ).map(param => config.createApiDecorator(param));

  const routeDecorator = config.createRouteDecorator(
    new ZodValidationPipe(
      config.schema,
      config.errorMessage !== undefined
        ? {errorMessage: config.errorMessage}
        : undefined,
    ),
  );

  return (target, propertyKey, parameterIndex) => {
    routeDecorator(target, propertyKey, parameterIndex);
    applyOpenApiMetadata(target, propertyKey, apiDecorators);
  };
}
