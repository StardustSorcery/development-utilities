import {BaseError} from '@stardustsorcery/lib-common';

/**
 * 同一タイトルのタスクが既に存在する場合に送出されるユースケース例外。
 */
export class DuplicateTaskTitleError extends BaseError {
  override readonly name = 'DuplicateTaskTitleError';

  constructor(title: string, options?: ErrorOptions) {
    super(`A task with title '${title}' already exists`, {
      errorOptions: options,
      retryable: false,
    });
  }
}
