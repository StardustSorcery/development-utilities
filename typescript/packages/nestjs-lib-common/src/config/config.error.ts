import {BaseError, type ValidationIssue} from '@stardustsorcery/lib-common';

/**
 * Options accepted by {@link ConfigError}.
 */
export interface ConfigErrorOptions extends ErrorOptions {
  /** Machine-readable error code (defaults to `'CONFIG_ERROR'`). */
  readonly code?: string;
  /** Optional structured validation issues (e.g. extracted from `ZodError`). */
  readonly issues?: readonly ValidationIssue[];
}

/**
 * Non-exposable internal error (`expose: false`, `category: 'INTERNAL'`) thrown when configuration
 * values, environment variables, `*_FILE` secret paths, mounted Kubernetes `secretsDir` entries,
 * or Zod configuration schemas are missing, invalid, or conflicting.
 */
export class ConfigError extends BaseError {
  override readonly name: string;

  constructor(message: string, options?: ConfigErrorOptions) {
    super(message, {
      ...(options?.cause !== undefined ? {cause: options.cause} : {}),
      ...(options?.issues !== undefined ? {issues: options.issues} : {}),
      category: 'INTERNAL',
      code: options?.code ?? 'CONFIG_ERROR',
      retryable: false,
      expose: false,
    });
    this.name = new.target.name;
  }
}
