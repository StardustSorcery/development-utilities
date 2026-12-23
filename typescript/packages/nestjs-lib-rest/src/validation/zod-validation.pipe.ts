import {
  Injectable,
  type ArgumentMetadata,
  type PipeTransform,
} from '@nestjs/common';
import {extractValidationIssues} from '@stardustsorcery/lib-common';
import type {ZodType} from 'zod';
import {ZodValidationException} from './zod-validation.exception.js';

/**
 * Configuration options for {@link ZodValidationPipe}.
 */
export interface ZodValidationPipeOptions {
  /** Custom occurrence-specific summary message when validation fails. */
  readonly errorMessage?: string;
}

/**
 * NestJS `PipeTransform` that validates and parses controller inputs against a Zod schema,
 * throwing a `400` {@link ZodValidationException} on failure.
 */
@Injectable()
export class ZodValidationPipe<
  TSchema extends ZodType = ZodType,
> implements PipeTransform {
  constructor(
    private readonly schema: TSchema,
    private readonly options?: ZodValidationPipeOptions,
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

      throw new ZodValidationException(
        extractValidationIssues(result.error) ?? [],
        {
          message: this.options?.errorMessage ?? defaultMessage,
          cause: result.error,
        },
      );
    }

    return result.data;
  }
}
