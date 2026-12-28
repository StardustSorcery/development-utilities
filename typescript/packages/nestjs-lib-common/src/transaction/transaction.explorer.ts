import {Injectable, type OnModuleInit} from '@nestjs/common';
import {DiscoveryService, MetadataScanner} from '@nestjs/core';
import {TransactionManagerRegistry} from './transaction-manager.registry.js';
import {
  TRANSACTIONAL_METHOD_METADATA,
  parseTransactionalOptions,
} from './transactional.decorator.js';
import {TransactionalService} from './transactional.service.js';

/**
 * NestJS `OnModuleInit` explorer scanning discovered providers and controllers via
 * `DiscoveryService` + `MetadataScanner` and idempotently wrapping method-level
 * `@Transactional(options?)` methods onto provider instances.
 */
@Injectable()
export class TransactionExplorer implements OnModuleInit {
  private readonly exploredInstances = new WeakSet<object>();
  private readonly wrappedMethods = new WeakSet<object>();

  constructor(
    private readonly discoveryService: DiscoveryService,
    private readonly metadataScanner: MetadataScanner,
    private readonly transactionalService: TransactionalService,
  ) {}

  onModuleInit(): void {
    const wrappers = [
      ...this.discoveryService.getProviders(),
      ...this.discoveryService.getControllers(),
    ];

    for (const wrapper of wrappers) {
      const rawInstance: unknown = wrapper.instance;
      if (typeof rawInstance !== 'object' || rawInstance === null) {
        continue;
      }

      if (
        rawInstance instanceof TransactionExplorer ||
        rawInstance instanceof TransactionalService ||
        rawInstance instanceof TransactionManagerRegistry
      ) {
        continue;
      }

      if (this.exploredInstances.has(rawInstance)) {
        continue;
      }
      this.exploredInstances.add(rawInstance);

      this.wrapInstanceMethods(rawInstance);
    }
  }

  private wrapInstanceMethods(instance: object): void {
    const prototype = Reflect.getPrototypeOf(instance);
    if (prototype === null || prototype === Object.prototype) {
      return;
    }

    const methodNames = this.metadataScanner.getAllMethodNames(prototype);

    for (const methodName of methodNames) {
      const candidate: unknown = Reflect.get(instance, methodName);
      if (typeof candidate !== 'function') {
        continue;
      }

      if (this.wrappedMethods.has(candidate)) {
        continue;
      }

      const rawMetadata: unknown = Reflect.getMetadata(
        TRANSACTIONAL_METHOD_METADATA,
        candidate,
      );
      if (rawMetadata === undefined) {
        continue;
      }

      const effectiveOptions = Object.freeze(
        parseTransactionalOptions(rawMetadata),
      );
      const transactionalService = this.transactionalService;

      const wrappedMethod = function (
        this: unknown,
        ...args: unknown[]
      ): Promise<unknown> {
        return transactionalService.run(
          () =>
            Promise.resolve().then((): unknown => {
              const result: unknown = Reflect.apply(candidate, this, args);
              return result;
            }),
          effectiveOptions,
        );
      };

      Reflect.defineProperty(wrappedMethod, 'name', {
        value: candidate.name,
        configurable: true,
      });
      Reflect.defineProperty(wrappedMethod, 'length', {
        value: candidate.length,
        configurable: true,
      });

      for (const metadataKey of Reflect.getMetadataKeys(candidate)) {
        const metadataValue: unknown = Reflect.getMetadata(
          metadataKey,
          candidate,
        );
        Reflect.defineMetadata(metadataKey, metadataValue, wrappedMethod);
      }

      this.wrappedMethods.add(wrappedMethod);

      Reflect.defineProperty(instance, methodName, {
        value: wrappedMethod,
        configurable: true,
        writable: true,
        enumerable: false,
      });
    }
  }
}
