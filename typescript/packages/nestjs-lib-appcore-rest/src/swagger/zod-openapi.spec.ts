import {z} from 'zod';
import {
  httpErrorOpenApiSchema,
  validationErrorOpenApiSchema,
  zodToOpenApiSchema,
} from './zod-openapi.js';

describe('swagger/zod-openapi', () => {
  it('converts Zod v4 schemas to OpenAPI 3.0 schema objects without $schema', () => {
    const schema = z.object({
      title: z.string().min(2),
      count: z.number().int().optional(),
    });

    const openApiSchema = zodToOpenApiSchema(schema);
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

    const outputSchema = zodToOpenApiSchema(schemaWithDefault) as {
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
