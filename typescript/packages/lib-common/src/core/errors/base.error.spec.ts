import vm from 'node:vm';
import {describe, expect, it} from 'vitest';
import {BaseError, isBaseError} from './base.error.js';
import type {ErrorCategory} from './error-category.js';

const BASE_ERROR_BRAND = Symbol.for('@stardustsorcery/lib-common/BaseError');

class DefaultTestError extends BaseError {
  override readonly name = 'DefaultTestError';
}

abstract class AbstractUpstreamError extends BaseError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, {
      category: 'UPSTREAM',
      cause: options?.cause,
      retryable: true,
    });
  }
}

class DerivedUpstreamError extends AbstractUpstreamError {
  override readonly name = 'DerivedUpstreamError';
}

describe('BaseError & isBaseError', () => {
  it('fails closed to INTERNAL category with expose = false and masked publicMessage by default', () => {
    const error = new DefaultTestError('DB connection pool exhausted');

    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(BaseError);
    expect(error).toMatchObject({
      name: 'DefaultTestError',
      message: 'DB connection pool exhausted',
      category: 'INTERNAL',
      code: 'INTERNAL_ERROR',
      retryable: false,
      expose: false,
      publicMessage: 'Internal server error',
    });
    expect(error.cause).toBeUndefined();
    expect(error.issues).toBeUndefined();
    expect(error.retryAfterSeconds).toBeUndefined();
  });

  it('bridges cause across multi-level inheritance and keeps BASE_ERROR_BRAND non-enumerable', () => {
    const cause = new Error('ECONNRESET');
    const error = new DerivedUpstreamError('Transient upstream failure', {
      cause,
    });

    expect(error).toBeInstanceOf(BaseError);
    expect(error).toBeInstanceOf(AbstractUpstreamError);
    expect(error).toMatchObject({
      name: 'DerivedUpstreamError',
      category: 'UPSTREAM',
      code: 'UPSTREAM_ERROR',
      retryable: true,
      expose: false,
      publicMessage: 'Upstream service error',
      cause,
    });

    expect(BASE_ERROR_BRAND in error).toBe(true);
    expect(Object.getOwnPropertySymbols(error)).not.toContain(BASE_ERROR_BRAND);
    expect(BASE_ERROR_BRAND in Object.assign({}, error)).toBe(false);
  });

  it('clones and freezes issues while rejecting invalid category, blank code, or invalid retryAfterSeconds', () => {
    const mutableIssues = [{path: 'title', message: 'Required'}];
    const error = new DefaultTestError('Validation failed', {
      category: 'VALIDATION',
      issues: mutableIssues,
      retryAfterSeconds: 0,
    });

    mutableIssues.push({path: 'extra', message: 'Mutated'});
    expect(error.issues).toEqual([{path: 'title', message: 'Required'}]);
    expect(Object.isFrozen(error.issues)).toBe(true);
    expect(Object.isFrozen(error.issues?.[0])).toBe(true);
    expect(error.retryAfterSeconds).toBe(0);

    expect(
      () =>
        new DefaultTestError('bad', {
          category: 'UNKNOWN' as ErrorCategory,
        }),
    ).toThrow(RangeError);
    expect(() => new DefaultTestError('bad', {code: '   '})).toThrow(
      RangeError,
    );
    expect(() => new DefaultTestError('bad', {retryAfterSeconds: -1})).toThrow(
      RangeError,
    );
    expect(
      () => new DefaultTestError('bad', {retryAfterSeconds: Number.NaN}),
    ).toThrow(RangeError);
  });

  it('validates same-realm, foreign-version, and cross-realm (node:vm) instances while rejecting spoofed or incomplete objects', () => {
    expect(isBaseError(new DefaultTestError('err'))).toBe(true);
    expect(isBaseError(new DerivedUpstreamError('err'))).toBe(true);

    const foreignValid = Object.assign(new Error('from other copy'), {
      [BASE_ERROR_BRAND]: true as const,
      category: 'CONFLICT' as const,
      code: 'CONFLICT',
      retryable: false,
      expose: true,
      publicMessage: 'from other copy',
    });
    expect(foreignValid instanceof BaseError).toBe(false);
    expect(isBaseError(foreignValid)).toBe(true);

    const foreignIncomplete = Object.assign(new Error('incomplete'), {
      [BASE_ERROR_BRAND]: true as const,
    });
    expect(isBaseError(foreignIncomplete)).toBe(false);

    const crossRealmBranded: unknown = vm.runInNewContext(`
      (() => {
        const brand = Symbol.for('@stardustsorcery/lib-common/BaseError');
        class VmError extends Error {
          constructor(msg) {
            super(msg);
            this.name = 'VmError';
            this.category = 'UNAVAILABLE';
            this.code = 'SERVICE_UNAVAILABLE';
            this.retryable = true;
            this.expose = false;
            this.publicMessage = 'Service temporarily unavailable';
          }
        }
        Object.defineProperty(VmError.prototype, brand, { value: true });
        return new VmError('from vm');
      })()
    `);
    const crossRealmSpoofed: unknown = vm.runInNewContext(`
      ({
        [Symbol.for('@stardustsorcery/lib-common/BaseError')]: true,
        [Symbol.toStringTag]: 'Error',
        name: 'Spoofed',
        message: 'not Error',
        category: 'INTERNAL',
        code: 'INTERNAL_ERROR',
        retryable: false,
        expose: false,
        publicMessage: 'Internal server error',
      })
    `);

    expect(isBaseError(crossRealmBranded)).toBe(true);
    expect(isBaseError(crossRealmSpoofed)).toBe(false);

    const errorRecord = Error as unknown as {isError?: unknown};
    const originalIsError = errorRecord.isError;
    errorRecord.isError = undefined;
    try {
      expect(isBaseError(crossRealmBranded)).toBe(true);
      expect(isBaseError(crossRealmSpoofed)).toBe(false);
    } finally {
      errorRecord.isError = originalIsError;
    }

    for (const candidate of [
      new Error('plain'),
      null,
      undefined,
      'x',
      500,
      {},
    ]) {
      expect(isBaseError(candidate)).toBe(false);
    }
  });
});
