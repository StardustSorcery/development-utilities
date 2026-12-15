import {BaseError} from '@stardustsorcery/lib-common';
import {DuplicateTaskTitleError} from './duplicate-task-title.error.js';

describe('DuplicateTaskTitleError', () => {
  it('extends BaseError with retryable = false and explicit name', () => {
    const cause = new Error('unique index violation');
    const error = new DuplicateTaskTitleError('Ship v1', {cause});

    expect(error).toBeInstanceOf(BaseError);
    expect(error.name).toBe('DuplicateTaskTitleError');
    expect(error.message).toBe("A task with title 'Ship v1' already exists");
    expect(error.retryable).toBe(false);
    expect(error.cause).toBe(cause);
  });
});
