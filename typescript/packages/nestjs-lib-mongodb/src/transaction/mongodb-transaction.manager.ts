import {extractValidationIssues} from '@stardustsorcery/lib-common';
import {
  TransactionError,
  type TransactionExecutionOptions,
  type TransactionManager,
} from '@stardustsorcery/nestjs-lib-common';
import type {
  ClientSession,
  ClientSessionOptions,
  TransactionOptions,
} from 'mongodb';
import {z} from 'zod';
import type {MongodbConnection} from '../connection/index.js';
import {
  PositiveFiniteTimeoutMsSchema,
  isPlainOptionsObject,
  validateOptionalPositiveTimeoutMs,
} from '../internal/schemas.js';

/**
 * Configuration options for {@link MongodbTransactionManager}.
 */
export interface MongodbTransactionManagerOptions {
  /**
   * When `true`, uses MongoDB's retrying `session.withTransaction(...)` loop instead of
   * 1-shot `session.startTransaction` / `commitTransaction` / `abortTransaction`.
   *
   * Defaults to `false` (1-shot RDBMS / Spring `@Transactional()` semantics so UseCase methods
   * are never implicitly re-executed multiple times).
   *
   * @default false
   */
  readonly retryTransientErrors?: boolean;
  /**
   * Optional default `TransactionOptions` merged beneath per-invocation `@Transactional(...)` options.
   */
  readonly defaultTransactionOptions?: TransactionOptions;
  /**
   * Optional default `ClientSessionOptions` passed to `client.startSession(...)`.
   */
  readonly defaultSessionOptions?: ClientSessionOptions;
}

/**
 * Typed MongoDB-specific `driverOptions` accepted via `@Transactional({ driverOptions: ... })`
 * or `TransactionalService.run(fn, { driverOptions: ... })`.
 */
export interface MongodbTransactionDriverOptions {
  /**
   * Opt-in per-transaction override enabling `session.withTransaction(...)` transient-error retries.
   */
  readonly retryTransientErrors?: boolean;
  /**
   * Optional `ClientSessionOptions` forwarded to `client.startSession(sessionOptions)`.
   */
  readonly sessionOptions?: ClientSessionOptions;
  /**
   * Optional MongoDB `TransactionOptions` object merged onto the mapped execution options.
   */
  readonly transactionOptions?: TransactionOptions;
}

/**
 * Resolved MongoDB driver session and transaction parameters produced by {@link mapMongodbTransactionOptions}.
 */
export interface MappedMongodbTransactionExecutionOptions {
  readonly transactionOptions: TransactionOptions | undefined;
  readonly sessionOptions: ClientSessionOptions | undefined;
  readonly retryTransientErrors: boolean;
}

function isValidTransactionOptions(
  value: unknown,
): value is TransactionOptions {
  if (!isPlainOptionsObject(value)) {
    return false;
  }
  if (
    value.maxCommitTimeMS !== undefined &&
    !PositiveFiniteTimeoutMsSchema.safeParse(value.maxCommitTimeMS).success
  ) {
    return false;
  }
  return true;
}

function isValidClientSessionOptions(
  value: unknown,
): value is ClientSessionOptions {
  if (!isPlainOptionsObject(value)) {
    return false;
  }
  if (
    value.causalConsistency !== undefined &&
    typeof value.causalConsistency !== 'boolean'
  ) {
    return false;
  }
  if (value.snapshot !== undefined && typeof value.snapshot !== 'boolean') {
    return false;
  }
  return true;
}

/**
 * Strict Zod v4 schema validating `options?.driverOptions` passed to {@link mapMongodbTransactionOptions}.
 * Rejects wrong runtime types (e.g. `retryTransientErrors: 'true'`) and unknown keys without `as` casts.
 */
export const MongodbTransactionDriverOptionsSchema = z.strictObject({
  retryTransientErrors: z.boolean().optional(),
  transactionOptions: z
    .custom<TransactionOptions>(isValidTransactionOptions, {
      message:
        'driverOptions.transactionOptions must be a plain TransactionOptions object (with positive finite maxCommitTimeMS if specified).',
    })
    .optional(),
  sessionOptions: z
    .custom<ClientSessionOptions>(isValidClientSessionOptions, {
      message:
        'driverOptions.sessionOptions must be a plain ClientSessionOptions object.',
    })
    .optional(),
});

function parseMongodbDriverOptions(
  rawDriverOptions: unknown,
): z.output<typeof MongodbTransactionDriverOptionsSchema> | undefined {
  if (rawDriverOptions === undefined) {
    return undefined;
  }
  const result =
    MongodbTransactionDriverOptionsSchema.safeParse(rawDriverOptions);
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
    throw new TransactionError(
      `Invalid MongoDB transaction driverOptions: ${detail}`,
      {
        cause: result.error,
        ...(issues !== undefined ? {issues} : {}),
      },
    );
  }
  return result.data;
}

/**
 * Maps DB-agnostic {@link TransactionExecutionOptions} (`timeoutMs`, `driverOptions`)
 * and manager defaults cleanly to MongoDB `TransactionOptions`, `ClientSessionOptions`,
 * and `retryTransientErrors`.
 */
export function mapMongodbTransactionOptions(
  options?: TransactionExecutionOptions,
  defaults?: MongodbTransactionManagerOptions,
): MappedMongodbTransactionExecutionOptions {
  const timeoutMs = validateOptionalPositiveTimeoutMs(
    options?.timeoutMs,
    'MongoDB transaction timeoutMs',
  );
  const driverOpts = parseMongodbDriverOptions(options?.driverOptions);

  const mergedTxOptions: TransactionOptions = {
    ...(defaults?.defaultTransactionOptions ?? {}),
    ...(timeoutMs !== undefined ? {maxCommitTimeMS: timeoutMs} : {}),
    ...(driverOpts?.transactionOptions ?? {}),
  };

  const hasTxOptions = Object.keys(mergedTxOptions).length > 0;

  const hasSessionOptions =
    defaults?.defaultSessionOptions !== undefined ||
    driverOpts?.sessionOptions !== undefined;
  const mergedSessionOptions: ClientSessionOptions | undefined =
    hasSessionOptions
      ? {
          ...(defaults?.defaultSessionOptions ?? {}),
          ...(driverOpts?.sessionOptions ?? {}),
        }
      : undefined;

  const retryTransientErrors =
    driverOpts?.retryTransientErrors ?? defaults?.retryTransientErrors ?? false;

  return {
    transactionOptions: hasTxOptions ? mergedTxOptions : undefined,
    sessionOptions: mergedSessionOptions,
    retryTransientErrors,
  };
}

/**
 * MongoDB implementation of `@stardustsorcery/nestjs-lib-common`'s {@link TransactionManager}
 * port binding `ClientSession` as the transaction context.
 *
 * Uses 1-shot `startTransaction` / `commitTransaction` / `abortTransaction` execution by default
 * (matching Spring / RDBMS `@Transactional()` semantics so UseCase methods are never implicitly
 * re-run twice), with opt-in `retryTransientErrors: true` delegating to `session.withTransaction(...)`.
 */
export class MongodbTransactionManager implements TransactionManager<ClientSession> {
  readonly name: string;
  readonly connection: MongodbConnection;
  private readonly options: MongodbTransactionManagerOptions;

  constructor(
    connection: MongodbConnection,
    options: MongodbTransactionManagerOptions = {},
  ) {
    this.connection = connection;
    this.name = connection.connectionName;
    this.options = options;
  }

  async executeInNewTransaction<T>(
    fn: (session: ClientSession) => Promise<T>,
    options?: TransactionExecutionOptions,
  ): Promise<T> {
    const mapped = mapMongodbTransactionOptions(options, this.options);

    await this.connection.connect();

    const session =
      mapped.sessionOptions !== undefined
        ? this.connection.client.startSession(mapped.sessionOptions)
        : this.connection.client.startSession();

    try {
      if (mapped.retryTransientErrors) {
        return mapped.transactionOptions !== undefined
          ? await session.withTransaction(
              activeSession => fn(activeSession),
              mapped.transactionOptions,
            )
          : await session.withTransaction(activeSession => fn(activeSession));
      }

      if (mapped.transactionOptions !== undefined) {
        session.startTransaction(mapped.transactionOptions);
      } else {
        session.startTransaction();
      }

      try {
        const result = await fn(session);
        await session.commitTransaction();
        return result;
      } catch (error) {
        if (session.inTransaction()) {
          await session.abortTransaction().catch(() => undefined);
        }
        throw error;
      }
    } finally {
      await session.endSession();
    }
  }
}
