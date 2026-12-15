import {applyDecorators, HttpStatus, UseInterceptors} from '@nestjs/common';
import {ApiResponse} from '@nestjs/swagger';
import type {Observable} from 'rxjs';
import type {z, ZodType} from 'zod';
import {zodToOpenApiSchema} from '../swagger/zod-openapi.js';
import {ZodResponseInterceptor} from '../validation/zod-response.interceptor.js';

type SuccessHttpStatus =
  200 | 201 | 202 | 203 | 204 | 205 | 206 | 207 | 208 | 226;

type ZodResponseReturnValue<TSchema extends ZodType> =
  | z.input<TSchema>
  | z.output<TSchema>
  | Promise<z.input<TSchema> | z.output<TSchema>>
  | Observable<z.input<TSchema> | z.output<TSchema>>;

/**
 * {@link ZodResponse} が返すメソッドデコレータ型。
 * 2xx ステータス指定時は、対象メソッドの戻り値型が Zod スキーマと整合するかをコンパイル時にも検証する。
 */
export type ZodResponseDecorator<
  TSchema extends ZodType = ZodType,
  TStatus extends number = typeof HttpStatus.OK,
> = [TStatus] extends [SuccessHttpStatus]
  ? <TMethod extends (...args: never) => ZodResponseReturnValue<TSchema>>(
      target: object,
      propertyKey: string | symbol,
      descriptor: TypedPropertyDescriptor<TMethod>,
    ) => void
  : MethodDecorator;

/**
 * {@link ZodResponse} のオプション。
 */
export interface ZodResponseOptions<
  TSchema extends ZodType = ZodType,
  TStatus extends number = typeof HttpStatus.OK,
> {
  /**
   * HTTP ステータスコード。
   *
   * @default 200
   */
  readonly status?: TStatus;
  /** レスポンスボディを表す Zod スキーマ。 */
  readonly schema: TSchema;
  /** OpenAPI レスポンスの説明。 */
  readonly description?: string;
  /**
   * 実行時にレスポンス値を Zod スキーマで検証・整形（未知フィールドの除去等）するかどうか。
   * パフォーマンスを優先して OpenAPI 定義のみ行いたい場合は `false` を指定する。
   *
   * @default true
   */
  readonly validate?: boolean;
}

/**
 * 単一の Zod スキーマから OpenAPI のレスポンス定義と実行時のレスポンス検証・整形を行うメソッドデコレータ。
 *
 * - 2xx の正常系だけでなく 4xx / 5xx の JSON エラーレスポンス定義にも利用できる。
 * - デフォルト（`validate: true`）では {@link ZodResponseInterceptor} により実行時にもパース・未知フィールド除去を行い、不整合時は内部エラー（500）とする。
 * - `validate: false` を指定すると Interceptor を登録せず OpenAPI 定義のみを行う。
 * - HTTP ステータスコード自体の実行時変更（`@HttpCode` 相当）は行わない。
 */
export function ZodResponse<
  TSchema extends ZodType,
  const TStatus extends number = typeof HttpStatus.OK,
>(
  options: ZodResponseOptions<TSchema, TStatus>,
): ZodResponseDecorator<TSchema, TStatus> {
  const status = options.status ?? HttpStatus.OK;
  const apiResponseDecorator = ApiResponse({
    status,
    ...(options.description !== undefined
      ? {description: options.description}
      : {}),
    schema: zodToOpenApiSchema(options.schema, {io: 'output'}),
  });

  const composed =
    options.validate === false
      ? apiResponseDecorator
      : applyDecorators(
          apiResponseDecorator,
          UseInterceptors(new ZodResponseInterceptor(options.schema, status)),
        );

  return composed;
}
