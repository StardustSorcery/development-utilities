import {
  HttpCode,
  HttpStatus,
  UseInterceptors,
  applyDecorators,
} from '@nestjs/common';
import {ApiResponse} from '@nestjs/swagger';
import type {Observable} from 'rxjs';
import type {ZodType, z} from 'zod';
import {zodToOpenApiSchema} from '../swagger/zod-openapi.js';
import {ZodResponseInterceptor} from '../validation/zod-response.interceptor.js';

type SuccessHttpStatus =
  200 | 201 | 202 | 203 | 204 | 205 | 206 | 207 | 208 | 226;

type UnwrapObservable<TValue> =
  TValue extends Observable<infer TInner> ? TInner : TValue;

type AllowedEmptyReturn<TReturn> =
  Promise<UnwrapObservable<Awaited<TReturn>>> extends Promise<void>
    ? TReturn
    : never;

type ZodResponseReturnValue<TSchema extends ZodType> =
  | z.input<TSchema>
  | z.output<TSchema>
  | Promise<z.input<TSchema> | z.output<TSchema>>
  | Observable<z.input<TSchema> | z.output<TSchema>>;

/**
 * Method decorator type returned by {@link ZodResponse} when `schema` is provided.
 * Enforces compile-time return type conformance for `2xx` status codes.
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
 * Method decorator type returned by {@link ZodResponse} for bodyless `204 No Content` responses.
 */
export type ZodNoContentResponseDecorator = <
  TMethod extends (...args: never) => AllowedEmptyReturn<ReturnType<TMethod>>,
>(
  target: object,
  propertyKey: string | symbol,
  descriptor: TypedPropertyDescriptor<TMethod>,
) => void;

/**
 * Options for {@link ZodResponse} when documenting and validating a JSON response body.
 */
export interface ZodResponseOptions<
  TSchema extends ZodType = ZodType,
  TStatus extends number = typeof HttpStatus.OK,
> {
  /**
   * HTTP status code.
   *
   * - When explicitly set to a `2xx` status (`200..299`), `@HttpCode(status)` is automatically applied
   *   so the runtime HTTP status code and OpenAPI response definition can never silently diverge.
   * - When omitted, OpenAPI documents `200 OK` and {@link ZodResponseInterceptor} validates any `2xx`
   *   runtime status (`200..299`, including `201 Created` on `@Post()`).
   *
   * @default 200
   */
  readonly status?: TStatus;
  /** Zod schema describing the response body (`io: 'output'`). */
  readonly schema: TSchema;
  /** OpenAPI response description. */
  readonly description?: string;
  /**
   * Whether to validate and strip unknown properties at runtime via {@link ZodResponseInterceptor}.
   * Defaults to `true` for `2xx` statuses and `false` for non-`2xx` statuses.
   */
  readonly validate?: boolean;
}

/**
 * Options for {@link ZodResponse} on bodyless `204 No Content` responses.
 */
export interface ZodNoContentResponseOptions {
  /** HTTP `204 No Content` status code. */
  readonly status: 204 | typeof HttpStatus.NO_CONTENT;
  readonly schema?: undefined;
  /** OpenAPI response description. */
  readonly description?: string;
}

/**
 * Method decorator registering an OpenAPI response definition and (for `2xx` JSON responses)
 * runtime response validation & unknown-field stripping via {@link ZodResponseInterceptor}.
 *
 * - Supports bodyless `204 No Content` (`@ZodResponse({ status: HttpStatus.NO_CONTENT })`) without emitting invalid OpenAPI `content`.
 * - Automatically applies `@HttpCode(status)` when an explicit `2xx` `status` is passed.
 * - Validates all `2xx` runtime statuses (`200..299`, including `201` on `@Post()`) when `status` is omitted.
 * - Defaults `validate` to `false` for non-`2xx` status codes (prefer {@link ApiProblemResponse} for RFC 9457 errors).
 */
export function ZodResponse(
  options: ZodNoContentResponseOptions,
): ZodNoContentResponseDecorator;
export function ZodResponse<
  TSchema extends ZodType,
  const TStatus extends number = typeof HttpStatus.OK,
>(
  options: ZodResponseOptions<TSchema, TStatus>,
): ZodResponseDecorator<TSchema, TStatus>;
export function ZodResponse(
  options: ZodNoContentResponseOptions | ZodResponseOptions<ZodType, number>,
): MethodDecorator {
  if (options.schema === undefined) {
    return applyDecorators(
      HttpCode(HttpStatus.NO_CONTENT),
      ApiResponse({
        status: HttpStatus.NO_CONTENT,
        ...(options.description !== undefined
          ? {description: options.description}
          : {}),
      }),
    );
  }

  const hasExplicitStatus = options.status !== undefined;
  const status: number = options.status ?? HttpStatus.OK;
  const is2xx = status >= 200 && status < 300;
  const isNoContent = status === 204;
  const shouldValidate = !isNoContent && (options.validate ?? is2xx);

  const apiResponseDecorator = ApiResponse({
    status,
    ...(options.description !== undefined
      ? {description: options.description}
      : {}),
    ...(!isNoContent
      ? {schema: zodToOpenApiSchema(options.schema, {io: 'output'})}
      : {}),
  });

  const decorators: (MethodDecorator | ClassDecorator)[] = [];
  if (hasExplicitStatus && is2xx) {
    decorators.push(HttpCode(status));
  }
  decorators.push(apiResponseDecorator);
  if (shouldValidate) {
    decorators.push(
      UseInterceptors(
        new ZodResponseInterceptor(
          options.schema,
          hasExplicitStatus ? status : undefined,
        ),
      ),
    );
  }

  return applyDecorators(...decorators);
}
