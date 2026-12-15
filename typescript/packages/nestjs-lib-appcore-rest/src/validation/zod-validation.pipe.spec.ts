import 'reflect-metadata';
import {BadRequestException} from '@nestjs/common';
import {z} from 'zod';
import {ZodValidationPipe} from './zod-validation.pipe.js';

describe('ZodValidationPipe', () => {
  const createItemSchema = z.object({
    name: z.string().min(2),
    count: z.coerce.number().int().positive(),
  });

  it('parses and coerces valid input according to the Zod schema', () => {
    const pipe = new ZodValidationPipe(createItemSchema);
    const parsed = pipe.transform({name: 'Widget', count: '3'}, {type: 'body'});
    expect(parsed).toEqual({name: 'Widget', count: 3});
  });

  it('throws BadRequestException with path and message issues without leaking Zod issue codes', () => {
    const pipe = new ZodValidationPipe(createItemSchema);

    try {
      pipe.transform({name: 'x', count: -1}, {type: 'body'});
      throw new Error('Expected BadRequestException');
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      if (error instanceof BadRequestException) {
        expect(error.getStatus()).toBe(400);
        const response = error.getResponse() as {
          statusCode: number;
          error: string;
          message: string;
          errors: {path?: string; message: string; code?: string}[];
        };
        expect(response).toMatchObject({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Request payload validation failed',
        });
        expect(response.errors).toHaveLength(2);
        expect(response.errors[0]?.path).toBe('name');
        expect(response.errors[0]?.code).toBeUndefined();
        expect(response.errors[1]?.path).toBe('count');
        expect(response.errors[1]?.code).toBeUndefined();
      }
    }
  });
});
