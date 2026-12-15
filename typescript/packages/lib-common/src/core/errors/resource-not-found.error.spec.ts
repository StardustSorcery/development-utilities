import {BaseError, isBaseError} from './base.error.js';
import {ResourceNotFoundError} from './resource-not-found.error.js';

describe('ResourceNotFoundError', () => {
  it('uses the default message, explicit name, and retryable = false when called with no arguments', () => {
    const error = new ResourceNotFoundError();

    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(BaseError);
    expect(error).toBeInstanceOf(ResourceNotFoundError);
    expect(isBaseError(error)).toBe(true);
    expect(error.name).toBe('ResourceNotFoundError');
    expect(error.message).toBe('Resource not found');
    expect(error.retryable).toBe(false);
    expect(error.cause).toBeUndefined();
  });

  it('accepts a custom message and bridges ErrorOptions.cause while keeping retryable = false', () => {
    const cause = new Error('row missing in storage');
    const error = new ResourceNotFoundError("Task 't-1' was not found", {
      cause,
    });

    expect(error.name).toBe('ResourceNotFoundError');
    expect(error.message).toBe("Task 't-1' was not found");
    expect(error.retryable).toBe(false);
    expect(error.cause).toBe(cause);
  });
});
