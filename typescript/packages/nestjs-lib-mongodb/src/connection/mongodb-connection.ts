import {getCurrentTransactionContext} from '@stardustsorcery/nestjs-lib-common';
import type {
  ClientSession,
  Collection,
  CollectionOptions,
  Db,
  Document,
  MongoClient,
} from 'mongodb';
import {validateOptionalPositiveTimeoutMs} from '../internal/schemas.js';
import {createSessionAwareCollectionProxy} from './mongodb-collection.proxy.js';
import {
  normalizeMongodbCollectionName,
  normalizeMongodbConnectionName,
} from './mongodb-tokens.js';

/**
 * Options for {@link MongodbConnection.ping}.
 */
export interface MongodbPingOptions {
  /**
   * Optional timeout in milliseconds for the `{ ping: 1 }` command.
   * Must be a positive finite number when provided.
   */
  readonly timeoutMs?: number;
  /**
   * Optional external `AbortSignal` cancelling the in-flight `{ ping: 1 }` command.
   */
  readonly signal?: AbortSignal;
}

function isMongodbClientSession(value: unknown): value is ClientSession {
  return (
    typeof value === 'object' &&
    value !== null &&
    'inTransaction' in value &&
    typeof value.inTransaction === 'function' &&
    'startTransaction' in value &&
    typeof value.startTransaction === 'function' &&
    'commitTransaction' in value &&
    typeof value.commitTransaction === 'function' &&
    'abortTransaction' in value &&
    typeof value.abortTransaction === 'function' &&
    'endSession' in value &&
    typeof value.endSession === 'function'
  );
}

/**
 * High-level NestJS DI facade wrapping a `MongoClient` and target `Db` with ambient `@Transactional()`
 * `ClientSession`-aware collection proxies, unproxied `rawCollection()`, timeout-bounded `{ ping: 1 }` checks,
 * and idempotent `connect()` / `close()`.
 */
export class MongodbConnection {
  readonly connectionName: string;
  readonly client: MongoClient;
  readonly db: Db;

  private connectPromise: Promise<void> | undefined;
  private closePromise: Promise<void> | undefined;
  private closed = false;

  constructor(client: MongoClient, db: Db, connectionName?: string) {
    this.connectionName = normalizeMongodbConnectionName(connectionName);
    this.client = client;
    this.db = db;
  }

  /**
   * Name of the target MongoDB database (`this.db.databaseName`).
   */
  get databaseName(): string {
    return this.db.databaseName;
  }

  /**
   * Active ambient `ClientSession` bound in `AsyncLocalStorage` for {@link connectionName}
   * during `@Transactional()` / `TransactionalService.run()` execution, or `undefined` otherwise.
   */
  get currentSession(): ClientSession | undefined {
    return getCurrentTransactionContext(
      this.connectionName,
      isMongodbClientSession,
    );
  }

  /**
   * Idempotently connects the underlying `MongoClient`.
   */
  async connect(): Promise<void> {
    if (this.closed) {
      throw new Error(
        `MongoDB connection "${this.connectionName}" is already closed.`,
      );
    }
    if (this.connectPromise !== undefined) {
      return this.connectPromise;
    }

    const pending = this.client
      .connect()
      .then(() => undefined)
      .catch((error: unknown) => {
        this.connectPromise = undefined;
        throw error;
      });
    this.connectPromise = pending;
    return pending;
  }

  /**
   * Returns the unproxied underlying MongoDB `Collection<TSchema>` from {@link db}.
   */
  rawCollection<TSchema extends Document = Document>(
    name: string,
    options?: CollectionOptions,
  ): Collection<TSchema> {
    const normalized = normalizeMongodbCollectionName(name);
    return options !== undefined
      ? this.db.collection<TSchema>(normalized, options)
      : this.db.collection<TSchema>(normalized);
  }

  /**
   * Returns a session-aware `Proxy` over MongoDB `Collection<TSchema>` that automatically
   * injects {@link currentSession} into CRUD / query calls when running inside `@Transactional()`.
   */
  collection<TSchema extends Document = Document>(
    name: string,
    options?: CollectionOptions,
  ): Collection<TSchema> {
    const raw = this.rawCollection<TSchema>(name, options);
    return createSessionAwareCollectionProxy(raw, () => this.currentSession);
  }

  /**
   * Executes `{ ping: 1 }` against {@link db}, enforcing optional `timeoutMs` and `signal` cancellation.
   */
  async ping(options?: MongodbPingOptions): Promise<void> {
    const timeoutMs = validateOptionalPositiveTimeoutMs(
      options?.timeoutMs,
      'MongoDB ping timeoutMs',
    );

    if (this.closed) {
      throw new Error(
        `MongoDB connection "${this.connectionName}" is already closed.`,
      );
    }

    const timeoutController =
      timeoutMs !== undefined ? new AbortController() : undefined;
    const effectiveSignal =
      timeoutController !== undefined && options?.signal !== undefined
        ? AbortSignal.any([options.signal, timeoutController.signal])
        : (timeoutController?.signal ?? options?.signal);

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const commandPromise =
        effectiveSignal !== undefined
          ? this.db.command({ping: 1}, {signal: effectiveSignal})
          : this.db.command({ping: 1});

      const result =
        timeoutMs !== undefined && timeoutController !== undefined
          ? await Promise.race([
              commandPromise,
              new Promise<never>((_resolve, reject) => {
                const timeoutError = new Error(
                  `MongoDB ping timed out after ${timeoutMs}ms (connection="${this.connectionName}", database="${this.databaseName}").`,
                );
                timer = setTimeout(() => {
                  timeoutController.abort(timeoutError);
                  reject(timeoutError);
                }, timeoutMs);
                timer.unref();
              }),
            ])
          : await commandPromise;

      if ('ok' in result && result.ok !== 1) {
        throw new Error(
          `MongoDB ping failed for database "${this.databaseName}" (ok=${String(result.ok)}).`,
        );
      }
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }

  /**
   * Returns whether {@link close} has been initiated or completed.
   */
  isClosed(): boolean {
    return this.closed;
  }

  /**
   * Idempotently closes the underlying `MongoClient`.
   * Repeated or concurrent calls share the same single `client.close()` promise.
   */
  async close(force?: boolean): Promise<void> {
    if (this.closePromise !== undefined) {
      return this.closePromise;
    }

    this.closed = true;
    const pending = (
      force !== undefined ? this.client.close(force) : this.client.close()
    ).catch((error: unknown) => {
      this.closed = false;
      this.closePromise = undefined;
      throw error;
    });
    this.closePromise = pending;
    return pending;
  }
}
