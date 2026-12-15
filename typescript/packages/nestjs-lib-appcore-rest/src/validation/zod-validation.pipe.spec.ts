import {HttpStatus} from '@nestjs/common';
import {describe, expect, it} from 'vitest';
import {z} from 'zod';
import {ZodValidationException} from './zod-validation.exception.js';
import {ZodValidationPipe} from './zod-validation.pipe.js';

describe('ZodValidationPipe & ZodValidationException', () => {
  const createItemSchema = z.object({
    name: z.string().min(2),
    count: z.coerce.number().int().positive(),
  });

  it('parses and coerces valid input according to the Zod schema', () => {
    const pipe = new ZodValidationPipe(createItemSchema);
    const parsed = pipe.transform({name: 'Widget', count: '3'}, {type: 'body'});
    expect(parsed).toEqual({name: 'Widget', count: 3});
  });

  it('throws 400 ZodValidationException with path and message issues without leaking Zod issue codes', () => {
    const pipe = new ZodValidationPipe(createItemSchema);

    try {
      pipe.transform({name: 'x', count: -1}, {type: 'body'});
      throw new Error('Expected ZodValidationException');
    } catch (error) {
      expect(error).toBeInstanceOf(ZodValidationException);
      if (error instanceof ZodValidationException) {
        expect(error.getStatus()).toBe(HttpStatus.BAD_REQUEST);
        expect(error.code).toBe('VALIDATION_FAILED');
        expect(error.message).toBe('Request payload validation failed');
        expect(error.issues).toHaveLength(2);
        expect(error.issues[0]?.path).toBe('name');
        expect('code' in (error.issues[0] ?? {})).toBe(false);
        expect(error.issues[1]?.path).toBe('count');
      }
    }
  });

  it('preserves empty-string object keys vs root-level issues and supports custom errorMessage', () => {
    const emptyKeySchema = z
      .object({'': z.string().min(3)})
      .refine(() => false, {message: 'Root invariant failed'});

    const pipe = new ZodValidationPipe(emptyKeySchema, {
      errorMessage: 'Custom validation message',
    });

    try {
      pipe.transform({'': 'x'}, {type: 'body'});
      throw new Error('Expected ZodValidationException');
    } catch (error) {
      expect(error).toBeInstanceOf(ZodValidationException);
      if (error instanceof ZodValidationException) {
        expect(error.message).toBe('Custom validation message');
        expect(error.issues).toEqual(
          expect.arrayContaining([
            expect.objectContaining({path: ''}),
            {message: 'Root invariant failed'},
          ]),
        );
      }
    }
  });
});
