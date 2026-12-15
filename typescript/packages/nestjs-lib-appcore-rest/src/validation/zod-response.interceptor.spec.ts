import 'reflect-metadata';
import {
  HttpStatus,
  type CallHandler,
  type ExecutionContext,
} from '@nestjs/common';
import {lastValueFrom, of} from 'rxjs';
import {z, ZodError} from 'zod';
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

  it('parses and strips unknown properties when the response status matches', async () => {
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

  it('skips parsing when the response status code differs from the configured status', async () => {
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

  it('throws ZodError when the returned payload violates the response schema', async () => {
    const interceptor = new ZodResponseInterceptor(
      publicUserSchema,
      HttpStatus.OK,
    );
    const context = createHttpExecutionContext();
    const next: CallHandler = {
      handle: () => of({id: 'u-1', name: 123}),
    };

    await expect(
      lastValueFrom(interceptor.intercept(context, next)),
    ).rejects.toBeInstanceOf(ZodError);
  });
});
