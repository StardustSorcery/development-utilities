import {describe, expect, it} from 'vitest';
import {z} from 'zod';
import {
  PROBLEM_DETAILS_SCHEMA_NAME,
  VALIDATION_PROBLEM_DETAILS_SCHEMA_NAME,
  problemDetailsOpenApiSchema,
  validationProblemDetailsOpenApiSchema,
  zodToOpenApiSchema,
} from './zod-openapi.js';

function hasKeyDeep(node: unknown, targetKey: string): boolean {
  if (typeof node !== 'object' || node === null) {
    return false;
  }
  if (targetKey in node) {
    return true;
  }
  return Object.values(node).some(child => hasKeyDeep(child, targetKey));
}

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

  it('converts Zod v4 schemas to inline OpenAPI 3.0 schemas without $schema or broken globalRegistry id definitions', () => {
    const sharedId = z.uuid().meta({
      id: 'GlobalEntityId',
      $schema: 'https://ignored',
      description: 'Entity UUID',
    });
    const schema = z.object({
      id: sharedId,
      parentId: sharedId.optional(),
      title: z.string().min(2),
    });

    const openApiSchema = zodToOpenApiSchema(schema, {io: 'output'});
    expect(hasKeyDeep(openApiSchema, '$schema')).toBe(false);
    expect('definitions' in openApiSchema).toBe(false);
    expect('$defs' in openApiSchema).toBe(false);
    expect(openApiSchema).toMatchObject({
      type: 'object',
      required: ['id', 'title'],
      properties: {
        id: {type: 'string', format: 'uuid', description: 'Entity UUID'},
        title: {type: 'string', minLength: 2},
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

  it('provides RFC 9457 ProblemDetails and ValidationProblemDetails OpenAPI 3.0 schemas', () => {
    expect(PROBLEM_DETAILS_SCHEMA_NAME).toBe('ProblemDetails');
    expect(VALIDATION_PROBLEM_DETAILS_SCHEMA_NAME).toBe(
      'ValidationProblemDetails',
    );
    expect(problemDetailsOpenApiSchema).toMatchObject({
      type: 'object',
      required: ['type', 'title', 'status'],
      properties: {
        type: {type: 'string', format: 'uri-reference'},
        title: {type: 'string'},
        status: {type: 'integer'},
        detail: {type: 'string'},
        instance: {type: 'string', format: 'uri-reference'},
        code: {type: 'string'},
        requestId: {type: 'string'},
      },
    });
    expect(validationProblemDetailsOpenApiSchema).toMatchObject({
      type: 'object',
      required: ['type', 'title', 'status', 'errors'],
    });
  });
});
