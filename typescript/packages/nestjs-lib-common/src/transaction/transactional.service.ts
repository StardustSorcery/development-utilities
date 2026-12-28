import {Injectable} from '@nestjs/common';
import {
  assertValidManagerKey,
  getCurrentTransactionContext,
  hasActiveTransaction,
  runWithTransactionContext,
  runWithoutTransactionContext,
} from './transaction-context.store.js';
import {TransactionManagerRegistry} from './transaction-manager.registry.js';
import {
  DEFAULT_TRANSACTION_MANAGER,
  type TransactionExecutionOptions,
  type TransactionManager,
  type TransactionManagerKey,
  type TransactionPropagation,
  type TransactionalOptions,
} from './transaction.types.js';
import {parseTransactionalOptions} from './transactional.decorator.js';

function toExecutionOptions(
  propagation: TransactionPropagation,
  options: TransactionalOptions | undefined,
): TransactionExecutionOptions {
  return {
    propagation,
    ...(options?.timeoutMs !== undefined ? {timeoutMs: options.timeoutMs} : {}),
    ...(options?.driverOptions !== undefined
      ? {driverOptions: options.driverOptions}
      : {}),
  };
}

/**
 * Central DB-agnostic transaction propagation engine (`REQUIRED` and `REQUIRES_NEW`),
 * resolving `'default'` to the canonical `manager.name` via {@link TransactionManagerRegistry}
 * and keying `AsyncLocalStorage` strictly by canonical `manager.name`.
 */
@Injectable()
export class TransactionalService {
  constructor(private readonly registry: TransactionManagerRegistry) {}

  /**
   * Executes `fn` according to `options.propagation` (`'REQUIRED'` by default) against `options.manager`
   * (`'default'` by default).
   */
  async run<T>(
    fn: () => Promise<T>,
    options?: TransactionalOptions,
  ): Promise<T> {
    const validated =
      options !== undefined ? parseTransactionalOptions(options) : undefined;
    const requestedKey = validated?.manager ?? DEFAULT_TRANSACTION_MANAGER;
    assertValidManagerKey(requestedKey);
    const propagation: TransactionPropagation =
      validated?.propagation ?? 'REQUIRED';

    const manager = this.registry.getOrThrow(requestedKey);
    const canonicalKey = manager.name;
    assertValidManagerKey(canonicalKey);

    const execOptions = toExecutionOptions(propagation, validated);

    if (propagation === 'REQUIRED') {
      if (hasActiveTransaction(canonicalKey)) {
        return fn();
      }
      return manager.executeInNewTransaction(
        context => runWithTransactionContext(canonicalKey, context, fn),
        execOptions,
      );
    }

    return runWithoutTransactionContext(canonicalKey, () =>
      manager.executeInNewTransaction(
        context => runWithTransactionContext(canonicalKey, context, fn),
        execOptions,
      ),
    );
  }

  /**
   * Resolves the active transaction context for `manager` (defaults to `'default'`),
   * mapping `'default'` to the registered manager's canonical `manager.name`.
   */
  getCurrentContext(
    manager?: TransactionManagerKey | TransactionManager,
  ): unknown;
  getCurrentContext<TContext>(
    manager: TransactionManagerKey | TransactionManager | undefined,
    guard: (value: unknown) => value is TContext,
  ): TContext | undefined;
  getCurrentContext<TContext>(
    manager:
      TransactionManagerKey | TransactionManager = DEFAULT_TRANSACTION_MANAGER,
    guard?: (value: unknown) => value is TContext,
  ): unknown {
    const canonicalKey = this.resolveCanonicalKey(manager);
    return guard !== undefined
      ? getCurrentTransactionContext(canonicalKey, guard)
      : getCurrentTransactionContext(canonicalKey);
  }

  /**
   * Returns `true` when an active transaction context exists for `manager` (defaults to `'default'`),
   * mapping `'default'` to the registered manager's canonical `manager.name`.
   */
  hasActiveTransaction(
    manager:
      TransactionManagerKey | TransactionManager = DEFAULT_TRANSACTION_MANAGER,
  ): boolean {
    return hasActiveTransaction(this.resolveCanonicalKey(manager));
  }

  private resolveCanonicalKey(
    managerOrKey: TransactionManagerKey | TransactionManager,
  ): TransactionManagerKey {
    if (typeof managerOrKey === 'object') {
      assertValidManagerKey(managerOrKey.name);
      return managerOrKey.name;
    }
    assertValidManagerKey(managerOrKey);
    return this.registry.get(managerOrKey)?.name ?? managerOrKey;
  }
}
