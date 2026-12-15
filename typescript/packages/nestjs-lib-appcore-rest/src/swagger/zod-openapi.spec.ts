import {z} from 'zod';
import {
  httpErrorOpenApiSchema,
  validationErrorOpenApiSchema,
  zodToOpenApiSchema,
} from './zod-openapi.js';

describe('swagger/zod-openapi', () => {
  it('requires explicit io option at compile time', () => {
    const schema = z.object({id: z.string()});
    const verifyCompileTimeConstraint = (): void => {
      // @ts-expect-error options with explicit io ("input" | "output") is required
      zodToOpenApiSchema(schema);
      // @ts-expect-error empty options object without io is rejected
      zodToOpenApiSchema(schema, {});
    };

    expect(verifyCompileTimeConstraint).toBeDefined();
  });

  it('converts Zod v4 schemas to OpenAPI 3.0 schema objects without $schema', () => {
    const schema = z.object({
      title: z.string().min(2),
      count: z.number().int().optional(),
    });

    const openApiSchema = zodToOpenApiSchema(schema, {io: 'output'});
    expect('$schema' in openApiSchema).toBe(false);
    expect(openApiSchema).toMatchObject({
      type: 'object',
      required: ['title'],
      properties: {
        title: {type: 'string', minLength: 2},
        count: {type: 'integer'},
      },
    });
  });

  it('treats .default(...) fields as optional when io is "input" and required when io is "output"', () => {
    const schemaWithDefault = z.object({
      title: z.string().min(1),
      limit: z.coerce.number().int().default(20),
    });

    const inputSchema = zodToOpenApiSchema(schemaWithDefault, {
      io: 'input',
    }) as {required?: string[]};
    expect(inputSchema.required).toEqual(['title']);

    const outputSchema = zodToOpenApiSchema(schemaWithDefault, {
      io: 'output',
    }) as {
      required?: string[];
    };
    expect(outputSchema.required).toEqual(['title', 'limit']);
  });

  it('provides status-agnostic HTTP error and validation error OpenAPI schemas', () => {
    expect(httpErrorOpenApiSchema).toEqual({
      type: 'object',
      required: ['statusCode', 'message'],
      properties: {
        statusCode: {type: 'integer'},
        error: {type: 'string'},
        message: {type: 'string'},
      },
    });
    expect(validationErrorOpenApiSchema).toMatchObject({
      type: 'object',
      required: ['statusCode', 'error', 'message', 'errors'],
    });
  });
});
