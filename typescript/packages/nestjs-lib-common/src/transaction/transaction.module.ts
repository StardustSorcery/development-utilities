import {Module, type DynamicModule} from '@nestjs/common';
import {DiscoveryModule} from '@nestjs/core';
import {TransactionManagerRegistry} from './transaction-manager.registry.js';
import {TransactionExplorer} from './transaction.explorer.js';
import {TransactionalService} from './transactional.service.js';

/**
 * Registration options for {@link TransactionModule.forRoot}.
 */
export interface TransactionModuleOptions {
  /**
   * Whether to expose {@link TransactionManagerRegistry} and {@link TransactionalService} globally.
   *
   * @default true
   */
  readonly isGlobal?: boolean;
}

/**
 * Internal singleton host module deduplicated by NestJS `ModulesContainer` per application container,
 * guaranteeing a single `TransactionManagerRegistry`, `TransactionalService`, and `TransactionExplorer`
 * even if `TransactionModule` / `TransactionModule.forRoot()` is imported across multiple modules.
 */
@Module({
  imports: [DiscoveryModule],
  providers: [
    TransactionManagerRegistry,
    TransactionalService,
    TransactionExplorer,
  ],
  exports: [TransactionManagerRegistry, TransactionalService],
})
class TransactionCoreModule {}

/**
 * DB-agnostic NestJS declarative transaction module providing {@link TransactionManagerRegistry},
 * {@link TransactionalService}, and {@link TransactionExplorer} (`@Transactional()` AOP method wrapper).
 */
@Module({
  imports: [TransactionCoreModule],
  exports: [TransactionCoreModule],
})
export class TransactionModule {
  static forRoot(options: TransactionModuleOptions = {}): DynamicModule {
    return {
      module: TransactionModule,
      ...((options.isGlobal ?? true) ? {global: true} : {}),
      imports: [TransactionCoreModule],
      exports: [TransactionCoreModule],
    };
  }
}
