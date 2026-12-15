import {
  HttpStatus,
  type CallHandler,
  type ExecutionContext,
} from '@nestjs/common';
import {lastValueFrom, of} from 'rxjs';
import {describe, expect, it} from 'vitest';
import {ZodError, z} from 'zod';
import {ZodResponseSerializationException} from './zod-response-serialization.exception.js';
import {ZodResponseInterceptor} from './zod-response.interceptor.js';

function createHttpExecutionContext(statusCode?: number): ExecutionContext {
  return {
    switchToHttp: () => ({
      getResponse: () => (statusCode !== undefined ? {statusCode} : {}),
    }),
  } as unknown as ExecutionContext;
}

describe('ZodResponseInterceptor', () => {
  const publicUserSchema = z.object({
    id: z.string(),
    name: z.string(),
  });

  it('parses and strips unknown properties when the explicit response status matches', async () => {
    const interceptor = new ZodResponseInterceptor(
      publicUserSchema,
      HttpStatus.OK,
    );
    const context = createHttpExecutionContext(HttpStatus.OK);
    const next: CallHandler = {
      handle: () => of({id: 'u-1', name: 'Alice', passwordHash: 'secret'}),
    };

    const result = await lastValueFrom(interceptor.intercept(context, next));
    expect(result).toEqual({id: 'u-1', name: 'Alice'});
  });

  it('validates any 2xx status (including 201 Created) when explicit status is omitted', async () => {
    const interceptor = new ZodResponseInterceptor(publicUserSchema);
    const createdContext = createHttpExecutionContext(HttpStatus.CREATED);
    const next: CallHandler = {
      handle: () => of({id: 'u-2', name: 'Bob', internalToken: 'must-strip'}),
    };

    const result = await lastValueFrom(
      interceptor.intercept(createdContext, next),
    );
    expect(result).toEqual({id: 'u-2', name: 'Bob'});
  });

  it('skips parsing when the response status code differs from an explicitly configured status', async () => {
    const errorSchema = z.object({
      statusCode: z.number(),
      message: z.string(),
    });
    const interceptor = new ZodResponseInterceptor(
      errorSchema,
      HttpStatus.NOT_FOUND,
    );
    const context = createHttpExecutionContext(HttpStatus.OK);
    const payload = {id: 'u-1', name: 'Alice'};
    const next: CallHandler = {
      handle: () => of(payload),
    };

    const result = await lastValueFrom(interceptor.intercept(context, next));
    expect(result).toBe(payload);
  });

  it('throws ZodResponseSerializationException (wrapping ZodError as cause) when the returned payload violates the response schema', async () => {
    const interceptor = new ZodResponseInterceptor(
      publicUserSchema,
      HttpStatus.OK,
    );
    const context = createHttpExecutionContext();
    const next: CallHandler = {
      handle: () => of({id: 'u-1', name: 123}),
    };

    try {
      await lastValueFrom(interceptor.intercept(context, next));
      throw new Error('Expected ZodResponseSerializationException');
    } catch (error) {
      expect(error).toBeInstanceOf(ZodResponseSerializationException);
      if (error instanceof ZodResponseSerializationException) {
        expect(error.status).toBe(HttpStatus.OK);
        expect(error.cause).toBeInstanceOf(ZodError);
        expect(error.issues[0]?.path).toBe('name');
      }
    }
  });
});
