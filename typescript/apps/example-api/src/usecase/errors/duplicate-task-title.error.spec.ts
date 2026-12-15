import {
  BaseError,
  ConflictError,
  isBaseError,
} from '@stardustsorcery/lib-common';
import {describe, expect, it} from 'vitest';
import {DuplicateTaskTitleError} from './duplicate-task-title.error.js';

describe('DuplicateTaskTitleError', () => {
  it('extends ConflictError and BaseError with semantic category, code, expose, and cause', () => {
    const cause = new Error('unique index violation');
    const error = new DuplicateTaskTitleError('Ship v1', {cause});

    expect(error).toBeInstanceOf(BaseError);
    expect(error).toBeInstanceOf(ConflictError);
    expect(isBaseError(error)).toBe(true);
    expect(error.name).toBe('DuplicateTaskTitleError');
    expect(error.category).toBe('CONFLICT');
    expect(error.code).toBe('DUPLICATE_TASK_TITLE');
    expect(error.message).toBe("A task with title 'Ship v1' already exists");
    expect(error.publicMessage).toBe(
      "A task with title 'Ship v1' already exists",
    );
    expect(error.expose).toBe(true);
    expect(error.retryable).toBe(false);
    expect(error.cause).toBe(cause);
  });
});
