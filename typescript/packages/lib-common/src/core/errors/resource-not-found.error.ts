import {BaseError} from './base.error.js';

/**
 * 指定されたリソースやエンティティが存在しない場合に送出するエラー。
 *
 * 常にリトライ不可（`retryable = false`）として扱われる。
 */
export class ResourceNotFoundError extends BaseError {
  override readonly name = 'ResourceNotFoundError';

  constructor(message = 'Resource not found', options?: ErrorOptions) {
    super(message, {errorOptions: options, retryable: false});
  }
}
