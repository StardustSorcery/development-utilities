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
  // Symbol.toStringTag による偽装オブジェクトを除外したうえで内部 [[ErrorData]] タグを判定する。
  if (Symbol.toStringTag in value) {
    return false;
  }
  return Object.prototype.toString.call(value) === '[object Error]';
}

export interface BaseErrorOptions {
  /**
   * Error コンストラクタにブリッジするオプション（`cause` 等）。
   */
  readonly errorOptions?: ErrorOptions;

  /**
   * このエラーをリトライ対象とみなすべきかを示すフラグ。
   */
  readonly retryable: boolean;
}

/**
 * モジュール境界・バージョン違い・異なる実行 realm（`node:vm` や `iframe` 等）を跨いで識別可能なグローバル Symbol ブランドを持つ抽象基底エラー。
 *
 * prod build（minify）後でもエラー名が短縮されないよう、具象サブクラスでは `override readonly name = '...'` を文字列リテラルで明示定義する必要がある。
 *
 * @example
 * ```ts
 * class TemporaryUpstreamError extends BaseError {
 *   override readonly name = 'TemporaryUpstreamError';
 *
 *   constructor(message: string, options?: ErrorOptions) {
 *     super(message, {errorOptions: options, retryable: true});
 *   }
 * }
 * ```
 */
export abstract class BaseError extends Error {
  readonly [BASE_ERROR_BRAND] = true;

  /**
   * エラー識別名。minify によるクラス名短縮の影響を受けないよう、具象サブクラス側で文字列リテラルとして定義する。
   */
  abstract override readonly name: string;

  /**
   * このエラーをリトライ対象とみなすべきかを示すフラグ。
   */
  readonly retryable: boolean;

  constructor(message: string, options?: BaseErrorOptions) {
    super(message, options?.errorOptions);
    this.retryable = options?.retryable ?? false;
  }
}

/**
 * 値が {@link BaseError} のサブクラスインスタンスかを判定する型ガード（同一・異種 realm および複数バージョン間対応）。
 */
export function isBaseError(error: unknown): error is BaseError {
  if (error instanceof BaseError) {
    return true;
  }

  return (
    isErrorLikeAcrossRealms(error) &&
    BASE_ERROR_BRAND in error &&
    error[BASE_ERROR_BRAND] === true
  );
}
