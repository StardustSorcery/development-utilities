import 'reflect-metadata';
import {Controller, Patch} from '@nestjs/common';
import {ApiOperation} from '@nestjs/swagger';
import {Test} from '@nestjs/testing';
import {z} from 'zod';
import {setupSwagger} from '../swagger/setup-swagger.js';
import {
  applyOpenApiMetadata,
  extractObjectParameterSchemas,
} from './openapi-param-metadata.js';

describe('openapi-param-metadata', () => {
  describe('extractObjectParameterSchemas', () => {
    const filterSchema = z.object({
      keyword: z.string().min(1).describe('Search keyword'),
      limit: z.number().int().optional(),
      page: z.coerce.number().int().default(1).describe('Page number'),
    });

    it('extracts required, description, and property schema when forceRequired is false', () => {
      const extracted = extractObjectParameterSchemas(filterSchema, false);
      expect(extracted).toMatchObject([
        {
          name: 'keyword',
          required: true,
          description: 'Search keyword',
          schema: {type: 'string', minLength: 1},
        },
        {
          name: 'limit',
          required: false,
          schema: {type: 'integer'},
        },
        {
          name: 'page',
          required: false,
          description: 'Page number',
          schema: {type: 'integer', default: 1},
        },
      ]);
      expect('description' in (extracted[0]?.schema ?? {})).toBe(false);
    });

    it('forces required=true for all properties when forceRequired is true', () => {
      const extracted = extractObjectParameterSchemas(filterSchema, true);
      expect(extracted.every(param => param.required)).toBe(true);
    });

    it('returns an empty array for non-object Zod schemas', () => {
      expect(extractObjectParameterSchemas(z.string(), false)).toEqual([]);
    });
  });

  describe('applyOpenApiMetadata', () => {
    it('ignores constructor parameter calls or missing method descriptors', () => {
      class Sample {
        value = 42;
      }
      expect(() => {
        applyOpenApiMetadata(Sample, undefined, []);
        applyOpenApiMetadata(Sample.prototype, 'missingMethod', []);
        applyOpenApiMetadata(new Sample(), 'value', []);
      }).not.toThrow();
    });

    it('deduplicates the 400 Validation failed response when invoked multiple times on one method', async () => {
      function FirstParam(): ParameterDecorator {
        return (target, propertyKey) => {
          applyOpenApiMetadata(target, propertyKey, [
            ApiOperation({summary: 'Combined endpoint'}),
          ]);
        };
      }
      function SecondParam(): ParameterDecorator {
        return (target, propertyKey) => {
          applyOpenApiMetadata(target, propertyKey, []);
        };
      }

      @Controller('combined')
      class CombinedController {
        @Patch(':id')
        update(@FirstParam() _first: unknown, @SecondParam() _second: unknown) {
          return {ok: true};
        }
      }

      const moduleRef = await Test.createTestingModule({
        controllers: [CombinedController],
      }).compile();
      const app = moduleRef.createNestApplication();
      const document = setupSwagger(app, {title: 'Dedupe Spec'});
      await app.init();

      try {
        const patchOp = document.paths['/combined/{id}']?.patch;
        expect(patchOp?.summary).toBe('Combined endpoint');
        expect(patchOp?.responses['400']).toMatchObject({
          description: 'Validation failed',
        });
      } finally {
        await app.close();
      }
    });
  });
});
