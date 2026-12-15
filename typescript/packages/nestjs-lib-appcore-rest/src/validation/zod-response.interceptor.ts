import {
  HttpStatus,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import {map, type Observable} from 'rxjs';
import type {ZodType} from 'zod';

interface HttpResponseLike {
  readonly statusCode?: number;
}

/**
 * 指定された HTTP ステータスコードのレスポンス値を Zod スキーマで検証・整形する NestJS Interceptor。
 *
 * オブジェクトスキーマによる未知フィールドの除去（情報漏洩防止）や変換を実行時に適用する。
 * スキーマ不整合時はサーバー内部の不変条件違反として `ZodError` をそのまま送出し、NestJS 標準の 500 処理へ委譲する。
 */
@Injectable()
export class ZodResponseInterceptor<
  TSchema extends ZodType = ZodType,
> implements NestInterceptor {
  constructor(
    private readonly schema: TSchema,
    private readonly status: number = HttpStatus.OK,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const response = context
      .switchToHttp()
      .getResponse<HttpResponseLike | undefined>();

    return next.handle().pipe(
      map((data: unknown) => {
        const currentStatus =
          typeof response?.statusCode === 'number'
            ? response.statusCode
            : HttpStatus.OK;
        // 同一メソッドに複数ステータス（例: 200 と 404）の @ZodResponse が付与されていても、
        // 実際に返却されるステータスコードに一致するスキーマのみを適用する。
        if (currentStatus !== this.status) {
          return data;
        }

        return this.schema.parse(data);
      }),
    );
  }
}
