import {AsyncLocalStorage} from 'node:async_hooks';
import {TransactionError} from './transaction.errors.js';
import {
  DEFAULT_TRANSACTION_MANAGER,
  type TransactionManager,
  type TransactionManagerKey,
} from './transaction.types.js';

/**
 * Immutable snapshot of active transaction contexts keyed strictly by canonical {@link TransactionManagerKey}.
 */
export type TransactionContextMap = ReadonlyMap<TransactionManagerKey, unknown>;

const TRANSACTION_CONTEXT_STORAGE_KEY = Symbol.for(
  '@stardustsorcery/nestjs-lib-common/transactionContextStorage',
);

function isTransactionContextStorage(
  value: unknown,
): value is AsyncLocalStorage<TransactionContextMap> {
  return value instanceof AsyncLocalStorage;
}

function getSharedTransactionContextStorage(): AsyncLocalStorage<TransactionContextMap> {
  const existing: unknown = Reflect.get(
    globalThis,
    TRANSACTION_CONTEXT_STORAGE_KEY,
  );
  if (isTransactionContextStorage(existing)) {
    return existing;
  }
  const created = new AsyncLocalStorage<TransactionContextMap>();
  Reflect.set(globalThis, TRANSACTION_CONTEXT_STORAGE_KEY, created);
  return created;
}

export function assertValidManagerKey(key: TransactionManagerKey): void {
  if (typeof key === 'string' && key.trim() === '') {
    throw new TransactionError(
      'Transaction manager key must not be an empty string.',
    );
  }
}

function resolveManagerKey(
  managerOrKey: TransactionManagerKey | TransactionManager,
): TransactionManagerKey {
  const key =
    typeof managerOrKey === 'object' ? managerOrKey.name : managerOrKey;
  assertValidManagerKey(key);
  return key;
}

/**
 * Returns the active transaction context bound in `AsyncLocalStorage` under the canonical key
 * of `manager` (defaults to `'default'`), or `undefined` when outside an active transaction.
 *
 * When a `guard` predicate is provided, narrows the context safely without type assertions.
 */
export function getCurrentTransactionContext(
  manager?: TransactionManagerKey | TransactionManager,
): unknown;
export function getCurrentTransactionContext<TContext>(
  manager: TransactionManagerKey | TransactionManager | undefined,
  guard: (value: unknown) => value is TContext,
): TContext | undefined;
export function getCurrentTransactionContext<TContext>(
  manager:
    TransactionManagerKey | TransactionManager = DEFAULT_TRANSACTION_MANAGER,
  guard?: (value: unknown) => value is TContext,
): unknown {
  const key = resolveManagerKey(manager);
  const raw = getSharedTransactionContextStorage().getStore()?.get(key);
  if (raw === undefined || guard === undefined) {
    return raw;
  }
  return guard(raw) ? raw : undefined;
}

/**
 * Returns `true` when an active transaction context is bound in `AsyncLocalStorage`
 * under `manager` (defaults to `'default'`).
 */
export function hasActiveTransaction(
  manager: TransactionManagerKey = DEFAULT_TRANSACTION_MANAGER,
): boolean {
  assertValidManagerKey(manager);
  return (
    getSharedTransactionContextStorage().getStore()?.get(manager) !== undefined
  );
}

/**
 * Executes `fn` inside a new `AsyncLocalStorage` scope binding `context` to canonical `manager`
 * while preserving active transaction contexts of any other transaction managers.
 */
export function runWithTransactionContext<T>(
  manager: TransactionManagerKey,
  context: unknown,
  fn: () => Promise<T>,
): Promise<T> {
  assertValidManagerKey(manager);
  const storage = getSharedTransactionContextStorage();
  const next = new Map<TransactionManagerKey, unknown>(storage.getStore());
  next.set(manager, context);
  return storage.run(next, fn);
}

/**
 * Executes `fn` inside a new `AsyncLocalStorage` scope with canonical `manager` suspended
 * (removed from the active context map for `REQUIRES_NEW`) while preserving active contexts
 * of all other managers.
 */
export function runWithoutTransactionContext<T>(
  manager: TransactionManagerKey,
  fn: () => Promise<T>,
): Promise<T> {
  assertValidManagerKey(manager);
  const storage = getSharedTransactionContextStorage();
  const current = storage.getStore();
  if (!current?.has(manager)) {
    return fn();
  }
  const next = new Map<TransactionManagerKey, unknown>(current);
  next.delete(manager);
  return storage.run(next, fn);
}
