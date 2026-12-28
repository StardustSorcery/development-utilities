import 'reflect-metadata';
import {extractValidationIssues} from '@stardustsorcery/lib-common';
import {z} from 'zod';
import {TransactionError} from './transaction.errors.js';
import type {TransactionalOptions} from './transaction.types.js';

/**
 * Cross-realm metadata key storing method-level `@Transactional(options?)` configuration.
 */
export const TRANSACTIONAL_METHOD_METADATA = Symbol.for(
  '@stardustsorcery/nestjs-lib-common/TRANSACTIONAL_METHOD_METADATA',
);

const TransactionManagerKeySchema = z.union([
  z.string().refine(value => value.trim() !== '', {
    message: 'Transaction manager key must not be an empty string.',
  }),
  z.symbol(),
]);

function isPlainRecordObject(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    (Reflect.getPrototypeOf(value) === Object.prototype ||
      Reflect.getPrototypeOf(value) === null)
  );
}

/**
 * Strict Zod v4 schema validating `@Transactional(options?)` and `TransactionalService.run(fn, options?)`
 * options at decoration time, metadata read time, and execution time.
 */
export const TransactionalOptionsSchema = z.strictObject({
  manager: TransactionManagerKeySchema.optional(),
  propagation: z.enum(['REQUIRED', 'REQUIRES_NEW']).optional(),
  timeoutMs: z.number().positive().optional(),
  driverOptions: z
    .custom<Readonly<Record<string, unknown>>>(isPlainRecordObject, {
      message: 'driverOptions must be a plain record object.',
    })
    .optional(),
});

/**
 * Parses and validates raw transactional options via {@link TransactionalOptionsSchema},
 * throwing {@link TransactionError} on invalid types, non-positive `timeoutMs`, or unknown keys.
 */
export function parseTransactionalOptions(
  input: unknown,
): TransactionalOptions {
  if (input === undefined) {
    return {};
  }

  const result = TransactionalOptionsSchema.safeParse(input);
  if (!result.success) {
    const issues = extractValidationIssues(result.error);
    const detail =
      issues !== undefined && issues.length > 0
        ? issues
            .map(issue =>
              issue.path !== undefined && issue.path !== ''
                ? `${issue.path}: ${issue.message}`
                : issue.message,
            )
            .join('; ')
        : result.error.message;

    throw new TransactionError(`Invalid @Transactional options: ${detail}`, {
      cause: result.error,
      ...(issues !== undefined ? {issues} : {}),
    });
  }

  const parsed = result.data;
  return {
    ...(parsed.manager !== undefined ? {manager: parsed.manager} : {}),
    ...(parsed.propagation !== undefined
      ? {propagation: parsed.propagation}
      : {}),
    ...(parsed.timeoutMs !== undefined ? {timeoutMs: parsed.timeoutMs} : {}),
    ...(parsed.driverOptions !== undefined
      ? {driverOptions: Object.freeze({...parsed.driverOptions})}
      : {}),
  };
}

/**
 * DB-agnostic method-level declarative transaction decorator for NestJS provider and controller methods.
 */
export function Transactional(options?: TransactionalOptions): MethodDecorator {
  const validatedOptions = Object.freeze(parseTransactionalOptions(options));

  return <T>(
    _target: object,
    propertyKey: string | symbol,
    descriptor: TypedPropertyDescriptor<T>,
  ): TypedPropertyDescriptor<T> => {
    const methodCandidate: unknown = descriptor.value;
    if (typeof methodCandidate !== 'function') {
      throw new TransactionError(
        `@Transactional can only decorate methods, received non-method property "${String(propertyKey)}".`,
      );
    }

    const existingRaw: unknown = Reflect.getOwnMetadata(
      TRANSACTIONAL_METHOD_METADATA,
      methodCandidate,
    );
    const effectiveOptions: TransactionalOptions =
      existingRaw !== undefined
        ? Object.freeze({
            ...parseTransactionalOptions(existingRaw),
            ...validatedOptions,
          })
        : validatedOptions;

    Reflect.defineMetadata(
      TRANSACTIONAL_METHOD_METADATA,
      effectiveOptions,
      methodCandidate,
    );
    return descriptor;
  };
}
