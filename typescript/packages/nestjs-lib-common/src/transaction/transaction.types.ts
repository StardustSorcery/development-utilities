/**
 * Identifier for a registered {@link TransactionManager} (e.g. `'default'`, `'activity-store'`, `'postgres'`, or a DI `symbol`).
 */
export type TransactionManagerKey = string | symbol;

/**
 * Default transaction manager key used when `@Transactional()` or `TransactionalService.run()` omits `manager`.
 */
export const DEFAULT_TRANSACTION_MANAGER = 'default';

/**
 * Supported declarative transaction propagation modes:
 * - `'REQUIRED'` (default): join active transaction for the target manager if one exists; otherwise start a new one.
 * - `'REQUIRES_NEW'`: suspend any active transaction for the target manager (preserving other managers) and start a new independent transaction.
 */
export type TransactionPropagation = 'REQUIRED' | 'REQUIRES_NEW';

/**
 * DB-agnostic execution options passed to a concrete {@link TransactionManager.executeInNewTransaction} implementation.
 */
export interface TransactionExecutionOptions {
  /** Transaction propagation behavior (`'REQUIRED'` by default). */
  readonly propagation?: TransactionPropagation;
  /** Optional positive finite transaction timeout in milliseconds (e.g. `maxCommitTimeMS`). */
  readonly timeoutMs?: number;
  /** Optional datastore-specific options interpreted by the concrete `TransactionManager`. */
  readonly driverOptions?: Readonly<Record<string, unknown>>;
}

/**
 * Options accepted by `@Transactional(options?)` and `TransactionalService.run(fn, options?)`.
 */
export interface TransactionalOptions extends TransactionExecutionOptions {
  /**
   * Target {@link TransactionManager} key (`'default'` when omitted).
   */
  readonly manager?: TransactionManagerKey;
}

/**
 * DB-agnostic transaction manager port implemented by concrete datastore packages
 * (e.g. `MongodbTransactionManager`, PostgreSQL `PoolClient` manager, MySQL connection manager).
 *
 * Concrete implementations ONLY need to start/commit/rollback a single physical transaction
 * in {@link executeInNewTransaction}; propagation (`REQUIRED` / `REQUIRES_NEW`) and canonical
 * `AsyncLocalStorage` context binding are handled centrally by `TransactionalService`.
 */
export interface TransactionManager<TContext = unknown> {
  /** Canonical unique key identifying this transaction manager (e.g. `'default'`, `'activity-store'`). */
  readonly name: TransactionManagerKey;
  /**
   * Starts a new physical database transaction, invokes `fn(context)`, commits if `fn` resolves,
   * and rolls back / aborts if `fn` rejects.
   */
  executeInNewTransaction<T>(
    fn: (context: TContext) => Promise<T>,
    options?: TransactionExecutionOptions,
  ): Promise<T>;
}

/**
 * Registration options for `TransactionManagerRegistry.register(...)`.
 */
export interface TransactionManagerRegisterOptions {
  /**
   * When `true`, binds `'default'` (`DEFAULT_TRANSACTION_MANAGER`) to this manager in `TransactionManagerRegistry`.
   */
  readonly isDefault?: boolean;
}
