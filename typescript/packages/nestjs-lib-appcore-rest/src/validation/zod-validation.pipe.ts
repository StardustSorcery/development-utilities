import {
  BadRequestException,
  HttpStatus,
  Injectable,
  type ArgumentMetadata,
  type PipeTransform,
} from '@nestjs/common';
import type {ZodError, ZodType} from 'zod';

/**
 * フィールド単位の入力検証エラー項目。
 */
export interface ValidationErrorIssue {
  /** エラーが発生したフィールドのドット区切りパス（ルート要素の場合は省略）。 */
  readonly path?: string;
  /** 検証エラーの説明メッセージ。 */
  readonly message: string;
}

function formatZodIssues(error: ZodError): ValidationErrorIssue[] {
  // API クライアントが特定のバリデーションライブラリの内部仕様（issue.code 等）に結合しないよう、
  // フィールドパスとメッセージのみに絞って整形する。
  return error.issues.map(issue => {
    const path = issue.path.map(segment => String(segment)).join('.');
    return {
      ...(path !== '' ? {path} : {}),
      message: issue.message,
    };
  });
}

/**
 * 指定された Zod スキーマでコントローラ入力を検証・パースする NestJS Pipe。
 * 検証失敗時はフィールド単位の `errors` を含む `BadRequestException` を送出する。
 */
@Injectable()
export class ZodValidationPipe<
  TSchema extends ZodType = ZodType,
> implements PipeTransform {
  constructor(
    private readonly schema: TSchema,
    private readonly errorMessage?: string,
  ) {}

  transform(value: unknown, metadata: ArgumentMetadata): unknown {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      const defaultMessage =
        metadata.type === 'query'
          ? 'Query parameter validation failed'
          : metadata.type === 'param'
            ? 'Route parameter validation failed'
            : 'Request payload validation failed';

      throw new BadRequestException(
        {
          statusCode: HttpStatus.BAD_REQUEST,
          error: 'Bad Request',
          message: this.errorMessage ?? defaultMessage,
          errors: formatZodIssues(result.error),
        },
        {cause: result.error},
      );
    }

    return result.data;
  }
}
