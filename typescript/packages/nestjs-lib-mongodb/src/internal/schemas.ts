import {z} from 'zod';

/**
 * Strict plain-object type guard matching only `{ ... }` objects with `Object.prototype`
 * (rejecting `null`, `Array`s, `Date`s, `RegExp`s, and custom class instances).
 */
export function isPlainOptionsObject(v: unknown): v is Record<string, unknown> {
  return (
    typeof v === 'object' &&
    v !== null &&
    !Array.isArray(v) &&
    Object.getPrototypeOf(v) === Object.prototype
  );
}

/**
 * Shared Zod v4 schema for positive finite timeout durations in milliseconds.
 * (`z.number()` in Zod v4 already rejects `NaN` and `±Infinity`.)
 */
export const PositiveFiniteTimeoutMsSchema = z.number().positive();

/**
 * Validates an optional `timeoutMs` duration using {@link PositiveFiniteTimeoutMsSchema},
 * throwing `RangeError` when non-positive, `NaN`, or non-finite.
 */
export function validateOptionalPositiveTimeoutMs(
  timeoutMs: number | undefined,
  label: string,
): number | undefined {
  if (timeoutMs === undefined) {
    return undefined;
  }
  const result = PositiveFiniteTimeoutMsSchema.safeParse(timeoutMs);
  if (!result.success) {
    throw new RangeError(
      `${label} must be a positive finite number, received ${String(timeoutMs)}.`,
      {cause: result.error},
    );
  }
  return result.data;
}

/**
 * Shared Zod v4 schema validating and trimming a MongoDB logical connection name.
 */
export const MongodbConnectionNameSchema = z
  .string()
  .trim()
  .min(1, {message: 'MongoDB connectionName must be a non-empty string.'});

/**
 * Shared Zod v4 schema validating and trimming a MongoDB collection name.
 */
export const MongodbCollectionNameSchema = z
  .string()
  .trim()
  .min(1, {message: 'MongoDB collectionName must be a non-empty string.'})
  .refine(name => !name.includes('\0') && !name.includes('$'), {
    message: 'MongoDB collectionName must not contain "$" or null characters.',
  });

/**
 * Shared Zod v4 schema validating and trimming a MongoDB database name.
 */
export const MongodbDatabaseNameSchema = z
  .string()
  .trim()
  .min(1, {message: 'MongoDB database name must not be empty.'})
  .refine(name => !/[/\\. "$*\0]/u.test(name), {
    message:
      'MongoDB database name must not contain "/", "\\", ".", " ", \'"\', "$", "*", or null characters.',
  });
