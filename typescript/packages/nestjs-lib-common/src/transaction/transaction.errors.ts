import {BaseError, type ValidationIssue} from '@stardustsorcery/lib-common';

/**
 * Options accepted by {@link TransactionError} and its subclasses.
 */
export interface TransactionErrorOptions extends ErrorOptions {
  /** Machine-readable error code (defaults to `'TRANSACTION_ERROR'`). */
  readonly code?: string;
  /** Optional structured validation issues (e.g. from `TransactionalOptionsSchema`). */
  readonly issues?: readonly ValidationIssue[];
}

/**
 * Non-exposable internal base error (`expose: false`, `category: 'INTERNAL'`) for declarative
 * and programmatic transaction infrastructure failures.
 */
export class TransactionError extends BaseError {
  override readonly name: string;

  constructor(message: string, options?: TransactionErrorOptions) {
    super(message, {
      ...(options?.cause !== undefined ? {cause: options.cause} : {}),
      ...(options?.issues !== undefined ? {issues: options.issues} : {}),
      category: 'INTERNAL',
      code: options?.code ?? 'TRANSACTION_ERROR',
      retryable: false,
      expose: false,
    });
    this.name = new.target.name;
  }
}

/**
 * Error thrown when a requested transaction manager key is not registered in `TransactionManagerRegistry`.
 */
export class TransactionManagerNotFoundError extends TransactionError {
  constructor(message: string, options?: TransactionErrorOptions) {
    super(message, {
      ...options,
      code: options?.code ?? 'TRANSACTION_MANAGER_NOT_FOUND',
    });
  }
}
