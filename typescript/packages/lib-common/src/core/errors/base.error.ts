const BASE_ERROR_BRAND = Symbol.for('@stardustsorcery/lib-common/BaseError');

export interface BaseErrorOptions {
  /**
   * Error コンストラクタにブリッジするオプション
   */
  readonly errorOptions?: ErrorOptions;

  /**
   * このエラーをリトライ対象とみなすべきかを示すフラグ。
   */
  readonly retryable: boolean;
}

/**
 * モジュール境界・バージョン違いを跨いだ識別用のグローバル Symbol ブランドを持つ。
 *
 * prod build（minify）後でもエラー名が短縮されないよう、具象サブクラスでは `override readonly name = '...'` を文字列リテラルで明示定義する必要がある。
 *
 * @example
 * ```ts
 * class ResourceNotFoundError extends BaseError {
 *   override readonly name = 'ResourceNotFoundError';
 *
 *   constructor(message: string, options?: ErrorOptions) {
 *     super(message, {errorOptions: options});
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
 * 値が {@link BaseError} のサブクラスインスタンスかを判定する型ガード。
 */
export function isBaseError(error: unknown): error is BaseError {
  const isInstanceOfBaseError = error instanceof BaseError;
  const isInstanceOfErrorWithBaseErrorBrandSymbol =
    error instanceof Error &&
    BASE_ERROR_BRAND in error &&
    error[BASE_ERROR_BRAND] === true;

  return isInstanceOfBaseError || isInstanceOfErrorWithBaseErrorBrandSymbol;
}
