import {
  ERROR_CATEGORY_METADATA,
  isErrorCategory,
  type ErrorCategory,
} from './error-category.js';
import {
  freezeValidationIssues,
  type ValidationIssue,
} from './validation-issue.js';

const BASE_ERROR_BRAND = Symbol.for('@stardustsorcery/lib-common/BaseError');

type ErrorConstructorWithIsError = ErrorConstructor & {
  readonly isError?: (value: unknown) => value is Error;
};

function isErrorLikeAcrossRealms(value: unknown): value is Error {
  if (value instanceof Error) {
    return true;
  }
  const errorCtor = Error as ErrorConstructorWithIsError;
  if (typeof errorCtor.isError === 'function') {
    return errorCtor.isError(value);
  }
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  if (Symbol.toStringTag in value) {
    return false;
  }
  return Object.prototype.toString.call(value) === '[object Error]';
}

export interface BaseErrorOptions extends ErrorOptions {
  /**
   * Transport-agnostic semantic error category.
   *
   * @default 'INTERNAL' (fail-closed)
   */
  readonly category?: ErrorCategory;

  /**
   * Stable machine-readable application/domain error code (e.g. `'DUPLICATE_TASK_TITLE'`).
   * Defaults to the canonical code of `category`.
   */
  readonly code?: string;

  /**
   * Whether the operation that produced this error is safe to retry.
   * Defaults to the canonical retryability of `category`.
   */
  readonly retryable?: boolean;

  /**
   * Whether `message` is safe to expose to external clients.
   * Defaults to `true` for 4xx client categories and `false` for 5xx/internal categories.
   */
  readonly expose?: boolean;

  /**
   * Explicit client-safe message. Defaults to `message` when `expose` is `true`,
   * or the category's generic public message when `expose` is `false`.
   */
  readonly publicMessage?: string;

  /**
   * Structured field/input validation issues (defensively copied and frozen).
   */
  readonly issues?: readonly ValidationIssue[];

  /**
   * Non-negative retry delay hint in seconds (e.g. for rate limits or temporary maintenance).
   */
  readonly retryAfterSeconds?: number;
}

/**
 * Abstract semantic base error carrying a cross-realm `Symbol.for` brand, transport-agnostic
 * {@link ErrorCategory}, stable machine-readable `code`, `retryable` hint, and an explicit
 * client-exposure boundary (`expose` / `publicMessage`).
 *
 * Concrete subclasses must declare `override readonly name = '...'` as a string literal so
 * class names survive production minification.
 */
export abstract class BaseError extends Error {
  declare readonly [BASE_ERROR_BRAND]: true;

  abstract override readonly name: string;
  readonly category: ErrorCategory;
  readonly code: string;
  readonly retryable: boolean;
  readonly expose: boolean;
  readonly publicMessage: string;
  readonly issues?: readonly ValidationIssue[];
  readonly retryAfterSeconds?: number;

  constructor(message: string, options?: BaseErrorOptions) {
    super(
      message,
      options !== undefined && 'cause' in options
        ? {cause: options.cause}
        : undefined,
    );
    Object.setPrototypeOf(this, new.target.prototype);

    const category = options?.category ?? 'INTERNAL';
    if (!isErrorCategory(category)) {
      throw new RangeError(
        `Invalid BaseError category: "${String(category)}".`,
      );
    }

    const descriptor = ERROR_CATEGORY_METADATA[category];
    const resolvedCode =
      options?.code !== undefined
        ? options.code.trim()
        : descriptor.defaultCode;
    if (resolvedCode === '') {
      throw new RangeError('BaseError code must be a non-empty string.');
    }

    if (
      options?.retryAfterSeconds !== undefined &&
      (!Number.isFinite(options.retryAfterSeconds) ||
        options.retryAfterSeconds < 0)
    ) {
      throw new RangeError(
        `BaseError retryAfterSeconds must be a finite non-negative number, received ${String(options.retryAfterSeconds)}.`,
      );
    }

    const expose = options?.expose ?? descriptor.defaultExpose;

    this.category = category;
    this.code = resolvedCode;
    this.retryable = options?.retryable ?? descriptor.defaultRetryable;
    this.expose = expose;
    this.publicMessage =
      options?.publicMessage ??
      (expose ? message : descriptor.defaultPublicMessage);

    if (options?.issues !== undefined) {
      this.issues = freezeValidationIssues(options.issues);
    }
    if (options?.retryAfterSeconds !== undefined) {
      this.retryAfterSeconds = options.retryAfterSeconds;
    }
  }
}

Object.defineProperty(BaseError.prototype, BASE_ERROR_BRAND, {
  value: true,
  enumerable: false,
  writable: false,
  configurable: false,
});

/**
 * Type guard checking whether `error` is a {@link BaseError} instance, including instances
 * created across module copies, package versions, or JavaScript realms (`node:vm`, `iframe`).
 */
export function isBaseError(error: unknown): error is BaseError {
  if (error instanceof BaseError) {
    return true;
  }

  if (
    !isErrorLikeAcrossRealms(error) ||
    !(BASE_ERROR_BRAND in error) ||
    (error as Record<symbol, unknown>)[BASE_ERROR_BRAND] !== true
  ) {
    return false;
  }

  const candidate = error as Partial<BaseError>;
  return (
    typeof candidate.name === 'string' &&
    typeof candidate.message === 'string' &&
    typeof candidate.retryable === 'boolean' &&
    isErrorCategory(candidate.category) &&
    typeof candidate.code === 'string' &&
    candidate.code.trim() !== '' &&
    typeof candidate.expose === 'boolean' &&
    typeof candidate.publicMessage === 'string'
  );
}
