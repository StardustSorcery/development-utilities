import {ConflictError} from '@stardustsorcery/lib-common';

/**
 * 同一タイトルのタスクが既に存在する場合に送出されるユースケース例外。
 *
 * `ConflictError`（`category: 'CONFLICT'`, `expose: true`, `retryable: false`）を継承しているため、
 * REST（RFC 9457 `409 Conflict`）および tRPC（`CONFLICT` / `appCode: 'DUPLICATE_TASK_TITLE'`）の双方で
 * 手動の `try/catch` なしに自動変換される。
 */
export class DuplicateTaskTitleError extends ConflictError {
  override readonly name = 'DuplicateTaskTitleError';

  constructor(title: string, options?: ErrorOptions) {
    super(`A task with title '${title}' already exists`, {
      code: 'DUPLICATE_TASK_TITLE',
      ...(options !== undefined && 'cause' in options
        ? {cause: options.cause}
        : {}),
    });
  }
}
