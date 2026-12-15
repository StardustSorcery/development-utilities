import vm from 'node:vm';
import {BaseError, isBaseError} from './base.error.js';

const BASE_ERROR_BRAND = Symbol.for('@stardustsorcery/lib-common/BaseError');

class DefaultOptionsTestError extends BaseError {
  override readonly name = 'DefaultOptionsTestError';
}

class RetryableTestError extends BaseError {
  override readonly name = 'RetryableTestError';

  constructor(message: string, options?: ErrorOptions) {
    super(message, {errorOptions: options, retryable: true});
  }
}

class NonRetryableTestError extends BaseError {
  override readonly name = 'NonRetryableTestError';

  constructor(message: string, options?: ErrorOptions) {
    super(message, {errorOptions: options, retryable: false});
  }
}

abstract class AbstractRetryableError extends BaseError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, {errorOptions: options, retryable: true});
  }
}

class DerivedRetryableTestError extends AbstractRetryableError {
  override readonly name = 'DerivedRetryableTestError';
}

describe('BaseError', () => {
  describe('constructor options and properties', () => {
    it('defaults retryable to false and leaves cause undefined when options are omitted', () => {
      const error = new DefaultOptionsTestError('Something failed');

      expect(error).toBeInstanceOf(Error);
      expect(error).toBeInstanceOf(BaseError);
      expect(error.name).toBe('DefaultOptionsTestError');
      expect(error.message).toBe('Something failed');
      expect(error.retryable).toBe(false);
      expect(error.cause).toBeUndefined();
      expect(error.stack).toBeDefined();
    });

    it('sets retryable = true and bridges errorOptions.cause to Error', () => {
      const rootCause = new Error('ECONNRESET');
      const error = new RetryableTestError('Temporary upstream failure', {
        cause: rootCause,
      });

      expect(error.name).toBe('RetryableTestError');
      expect(error.message).toBe('Temporary upstream failure');
      expect(error.retryable).toBe(true);
      expect(error.cause).toBe(rootCause);
    });

    it('sets retryable = false and bridges non-Error cause values via errorOptions', () => {
      const rawCause = {code: 'INVALID_STATE'};
      const error = new NonRetryableTestError('Domain rule violated', {
        cause: rawCause,
      });

      expect(error.name).toBe('NonRetryableTestError');
      expect(error.retryable).toBe(false);
      expect(error.cause).toBe(rawCause);
    });

    it('preserves retryable and overridden name across multi-level inheritance', () => {
      const error = new DerivedRetryableTestError('Nested transient failure');

      expect(error).toBeInstanceOf(BaseError);
      expect(error).toBeInstanceOf(AbstractRetryableError);
      expect(error.name).toBe('DerivedRetryableTestError');
      expect(error.retryable).toBe(true);
    });
  });

  describe('isBaseError', () => {
    it('returns true for concrete BaseError subclass instances', () => {
      expect(isBaseError(new DefaultOptionsTestError('err'))).toBe(true);
      expect(isBaseError(new RetryableTestError('err'))).toBe(true);
      expect(isBaseError(new DerivedRetryableTestError('err'))).toBe(true);
    });

    it('returns true for a foreign Error carrying the global BaseError brand symbol set to true', () => {
      const foreignBaseError = Object.assign(new Error('from other version'), {
        [BASE_ERROR_BRAND]: true as const,
        retryable: false,
      });

      expect(foreignBaseError instanceof BaseError).toBe(false);
      expect(isBaseError(foreignBaseError)).toBe(true);
    });

    it('detects BaseError instances created in a different JavaScript realm (node:vm)', () => {
      const crossRealmBrandedError: unknown = vm.runInNewContext(`
        (() => {
          const brand = Symbol.for('@stardustsorcery/lib-common/BaseError');
          class CrossRealmError extends Error {
            constructor(message) {
              super(message);
              this.name = 'CrossRealmError';
              this.retryable = true;
              this[brand] = true;
            }
          }
          return new CrossRealmError('from vm realm');
        })()
      `);
      const crossRealmPlainError: unknown = vm.runInNewContext(
        `new Error('plain vm error')`,
      );
      const crossRealmFakeObject: unknown = vm.runInNewContext(`
        ({
          [Symbol.for('@stardustsorcery/lib-common/BaseError')]: true,
          [Symbol.toStringTag]: 'Error',
          name: 'SpoofedError',
          message: 'not a real Error',
          retryable: false,
        })
      `);

      expect(crossRealmBrandedError instanceof Error).toBe(false);
      expect(crossRealmBrandedError instanceof BaseError).toBe(false);
      expect(isBaseError(crossRealmBrandedError)).toBe(true);
      expect(isBaseError(crossRealmPlainError)).toBe(false);
      expect(isBaseError(crossRealmFakeObject)).toBe(false);

      // Verify Object.prototype.toString fallback path for older ES2023 runtimes without Error.isError
      const errorRecord = Error as unknown as {isError?: unknown};
      const originalIsError = errorRecord.isError;
      errorRecord.isError = undefined;
      try {
        expect(isBaseError(crossRealmBrandedError)).toBe(true);
        expect(isBaseError(crossRealmPlainError)).toBe(false);
        expect(isBaseError(crossRealmFakeObject)).toBe(false);
      } finally {
        errorRecord.isError = originalIsError;
      }
    });

    it('returns false when the brand symbol on an Error is not strictly true', () => {
      const falsyBrandedError = Object.assign(new Error('not branded'), {
        [BASE_ERROR_BRAND]: false,
      });
      const stringBrandedError = Object.assign(new Error('invalid brand'), {
        [BASE_ERROR_BRAND]: 'true',
      });

      expect(isBaseError(falsyBrandedError)).toBe(false);
      expect(isBaseError(stringBrandedError)).toBe(false);
    });

    it('returns false for non-Error objects even if they carry the brand symbol', () => {
      const fakeObject = {
        [BASE_ERROR_BRAND]: true,
        name: 'FakeError',
        message: 'not an Error instance',
        retryable: false,
      };

      expect(isBaseError(fakeObject)).toBe(false);
    });

    it('returns false for plain Error instances and primitive values', () => {
      expect(isBaseError(new Error('plain'))).toBe(false);
      expect(isBaseError(new TypeError('type'))).toBe(false);
      expect(isBaseError(null)).toBe(false);
      expect(isBaseError(undefined)).toBe(false);
      expect(isBaseError('error')).toBe(false);
      expect(isBaseError(500)).toBe(false);
      expect(isBaseError({})).toBe(false);
    });
  });
});
