import {
  HttpStatus,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import {map, type Observable} from 'rxjs';
import type {ZodType} from 'zod';
import {ZodResponseSerializationException} from './zod-response-serialization.exception.js';

interface HttpResponseStatusLike {
  readonly statusCode?: number;
}

function isSuccessHttpStatus(status: number): boolean {
  return status >= 200 && status < 300;
}

/**
 * NestJS `NestInterceptor` that validates and strips unknown properties on controller return values
 * using a Zod schema.
 *
 * - When `status` is explicitly provided, parses responses matching that exact HTTP status code.
 * - When `status` is omitted (`undefined`), parses any `2xx` (`200..299`) response (including `201`
 *   on `@Post()` handlers) so secret/internal field stripping is never silently bypassed.
 * - On schema mismatch, throws {@link ZodResponseSerializationException} to fail closed with `500`
 *   without exposing raw `ZodError` details to clients.
 */
@Injectable()
export class ZodResponseInterceptor<
  TSchema extends ZodType = ZodType,
> implements NestInterceptor {
  constructor(
    private readonly schema: TSchema,
    private readonly status?: number,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const response = context
      .switchToHttp()
      .getResponse<HttpResponseStatusLike | undefined>();

    return next.handle().pipe(
      map((data: unknown) => {
        const currentStatus =
          typeof response?.statusCode === 'number'
            ? response.statusCode
            : HttpStatus.OK;

        const shouldValidate =
          this.status !== undefined
            ? currentStatus === this.status
            : isSuccessHttpStatus(currentStatus);

        if (!shouldValidate) {
          return data;
        }

        const parsed = this.schema.safeParse(data);
        if (!parsed.success) {
          throw new ZodResponseSerializationException(
            parsed.error,
            currentStatus,
          );
        }

        return parsed.data;
      }),
    );
  }
}
