import {Injectable} from '@nestjs/common';
import {assertValidManagerKey} from './transaction-context.store.js';
import {TransactionManagerNotFoundError} from './transaction.errors.js';
import {
  DEFAULT_TRANSACTION_MANAGER,
  type TransactionManager,
  type TransactionManagerKey,
  type TransactionManagerRegisterOptions,
} from './transaction.types.js';

function formatManagerKey(key: TransactionManagerKey): string {
  return typeof key === 'symbol' ? key.toString() : `"${key}"`;
}

/**
 * NestJS DI registry mapping canonical {@link TransactionManagerKey}s (and optional `'default'`)
 * to concrete {@link TransactionManager} implementations (MongoDB, PostgreSQL, MySQL, etc.).
 */
@Injectable()
export class TransactionManagerRegistry {
  private readonly managersByKey = new Map<
    TransactionManagerKey,
    TransactionManager
  >();

  /**
   * Registers a {@link TransactionManager} under its canonical `manager.name`, plus `'default'`
   * when `options.isDefault` is `true`.
   *
   * @returns Idempotent cleanup function unregistering this registration if still active.
   */
  register(
    manager: TransactionManager,
    options: TransactionManagerRegisterOptions = {},
  ): () => void {
    assertValidManagerKey(manager.name);
    this.managersByKey.set(manager.name, manager);

    const bindDefault = options.isDefault === true;
    if (bindDefault) {
      this.managersByKey.set(DEFAULT_TRANSACTION_MANAGER, manager);
    }

    return (): void => {
      if (this.managersByKey.get(manager.name) === manager) {
        this.managersByKey.delete(manager.name);
      }
      if (
        bindDefault &&
        this.managersByKey.get(DEFAULT_TRANSACTION_MANAGER) === manager
      ) {
        this.managersByKey.delete(DEFAULT_TRANSACTION_MANAGER);
      }
    };
  }

  /**
   * Unregisters a manager by key. When `key` is the manager's canonical `manager.name` and it is also
   * bound as `'default'`, removes both bindings.
   */
  unregister(key: TransactionManagerKey): boolean {
    assertValidManagerKey(key);
    const manager = this.managersByKey.get(key);
    if (manager === undefined) {
      return false;
    }

    this.managersByKey.delete(key);
    if (
      key === manager.name &&
      this.managersByKey.get(DEFAULT_TRANSACTION_MANAGER) === manager
    ) {
      this.managersByKey.delete(DEFAULT_TRANSACTION_MANAGER);
    }
    return true;
  }

  /**
   * Returns `true` when a {@link TransactionManager} is registered for `key` (defaults to `'default'`).
   */
  has(key: TransactionManagerKey = DEFAULT_TRANSACTION_MANAGER): boolean {
    assertValidManagerKey(key);
    return this.managersByKey.has(key);
  }

  /**
   * Resolves the {@link TransactionManager} registered for `key` (defaults to `'default'`), or `undefined`.
   */
  get(
    key: TransactionManagerKey = DEFAULT_TRANSACTION_MANAGER,
  ): TransactionManager | undefined {
    assertValidManagerKey(key);
    return this.managersByKey.get(key);
  }

  /**
   * Resolves the {@link TransactionManager} registered for `key` (defaults to `'default'`),
   * throwing {@link TransactionManagerNotFoundError} when not found.
   */
  getOrThrow(
    key: TransactionManagerKey = DEFAULT_TRANSACTION_MANAGER,
  ): TransactionManager {
    const manager = this.get(key);
    if (manager === undefined) {
      throw new TransactionManagerNotFoundError(
        `No TransactionManager is registered for key ${formatManagerKey(key)}.`,
      );
    }
    return manager;
  }

  /**
   * Removes all registered transaction managers.
   */
  clear(): void {
    this.managersByKey.clear();
  }
}
