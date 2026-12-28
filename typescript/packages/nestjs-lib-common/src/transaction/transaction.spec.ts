import {
  Injectable,
  SetMetadata,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import {Reflector} from '@nestjs/core';
import {Test} from '@nestjs/testing';
import {BaseError, isBaseError} from '@stardustsorcery/lib-common';
import {describe, expect, it} from 'vitest';
import * as nestjsCommonExports from '../index.js';
import {
  DEFAULT_TRANSACTION_MANAGER,
  TRANSACTIONAL_METHOD_METADATA,
  TransactionError,
  TransactionManagerNotFoundError,
  TransactionManagerRegistry,
  TransactionModule,
  Transactional,
  TransactionalOptionsSchema,
  TransactionalService,
  getCurrentTransactionContext,
  hasActiveTransaction,
  parseTransactionalOptions,
  runWithTransactionContext,
  runWithoutTransactionContext,
  type TransactionExecutionOptions,
  type TransactionManager,
  type TransactionManagerKey,
} from './index.js';

interface FakeTxSession {
  readonly txId: string;
  readonly managerName: TransactionManagerKey;
  readonly options: TransactionExecutionOptions | undefined;
  status: 'active' | 'committed' | 'aborted';
  readonly writes: string[];
}

function isFakeTxSession(value: unknown): value is FakeTxSession {
  return (
    typeof value === 'object' &&
    value !== null &&
    'txId' in value &&
    typeof value.txId === 'string' &&
    'writes' in value &&
    Array.isArray(value.writes)
  );
}

class FakeTransactionManager implements TransactionManager<FakeTxSession> {
  public readonly sessions: FakeTxSession[] = [];
  private counter = 0;

  constructor(public readonly name: TransactionManagerKey = 'default') {}

  async executeInNewTransaction<T>(
    fn: (context: FakeTxSession) => Promise<T>,
    options?: TransactionExecutionOptions,
  ): Promise<T> {
    this.counter += 1;
    const session: FakeTxSession = {
      txId: `${String(this.name)}-tx-${this.counter}`,
      managerName: this.name,
      options,
      status: 'active',
      writes: [],
    };
    this.sessions.push(session);

    try {
      const result = await fn(session);
      session.status = 'committed';
      return result;
    } catch (error) {
      session.status = 'aborted';
      throw error;
    }
  }
}

describe('TransactionError hierarchy, YAGNI surface & context store', () => {
  it('constructs TransactionError hierarchy extending BaseError (expose: false) and removes YAGNI exports', () => {
    expect(DEFAULT_TRANSACTION_MANAGER).toBe('default');

    const base = new TransactionError('base error');
    const missing = new TransactionManagerNotFoundError('missing manager');

    expect(base).toBeInstanceOf(Error);
    expect(base).toBeInstanceOf(BaseError);
    expect(base).toBeInstanceOf(TransactionError);
    expect(isBaseError(base)).toBe(true);
    expect(base.name).toBe('TransactionError');
    expect(base.category).toBe('INTERNAL');
    expect(base.code).toBe('TRANSACTION_ERROR');
    expect(base.expose).toBe(false);

    expect(missing).toBeInstanceOf(Error);
    expect(missing).toBeInstanceOf(BaseError);
    expect(missing).toBeInstanceOf(TransactionError);
    expect(missing).toBeInstanceOf(TransactionManagerNotFoundError);
    expect(isBaseError(missing)).toBe(true);
    expect(missing.name).toBe('TransactionManagerNotFoundError');
    expect(missing.code).toBe('TRANSACTION_MANAGER_NOT_FOUND');
    expect(missing.expose).toBe(false);

    // Verify YAGNI removals
    expect('TransactionPropagationError' in nestjsCommonExports).toBe(false);
    expect('TRANSACTIONAL_CLASS_METADATA' in nestjsCommonExports).toBe(false);
    expect('createTransactionalDecorator' in nestjsCommonExports).toBe(false);
    expect('mergeTransactionalOptions' in nestjsCommonExports).toBe(false);
    expect('TransactionContextStore' in nestjsCommonExports).toBe(false);
  });

  it('isolates multi-manager AsyncLocalStorage contexts and suspends single managers immutably', async () => {
    expect(hasActiveTransaction()).toBe(false);
    expect(getCurrentTransactionContext()).toBeUndefined();

    const isIdObj = (v: unknown): v is {readonly id: string} =>
      typeof v === 'object' &&
      v !== null &&
      'id' in v &&
      typeof v.id === 'string';

    await runWithTransactionContext(
      'activity-store',
      {id: 'mongo-1'},
      async () => {
        expect(hasActiveTransaction('activity-store')).toBe(true);
        expect(hasActiveTransaction('postgres')).toBe(false);
        expect(getCurrentTransactionContext('activity-store')).toEqual({
          id: 'mongo-1',
        });
        expect(getCurrentTransactionContext('activity-store', isIdObj)).toEqual(
          {id: 'mongo-1'},
        );

        await runWithTransactionContext('postgres', {id: 'pg-1'}, async () => {
          expect(hasActiveTransaction('activity-store')).toBe(true);
          expect(hasActiveTransaction('postgres')).toBe(true);

          // Suspend ONLY 'activity-store'; 'postgres' context MUST remain active
          await runWithoutTransactionContext('activity-store', () => {
            expect(hasActiveTransaction('activity-store')).toBe(false);
            expect(
              getCurrentTransactionContext('activity-store'),
            ).toBeUndefined();
            expect(hasActiveTransaction('postgres')).toBe(true);
            expect(getCurrentTransactionContext('postgres', isIdObj)).toEqual({
              id: 'pg-1',
            });
            return Promise.resolve();
          });

          // Outer scope restored untouched
          expect(
            getCurrentTransactionContext('activity-store', isIdObj),
          ).toEqual({id: 'mongo-1'});
        });
      },
    );

    expect(hasActiveTransaction('activity-store')).toBe(false);
  });
});

describe('Zod v4 TransactionalOptionsSchema validation', () => {
  it('validates @Transactional options eagerly at decoration time, metadata read time, and service.run time', async () => {
    expect(
      TransactionalOptionsSchema.parse({
        manager: 'activity-store',
        propagation: 'REQUIRES_NEW',
        timeoutMs: 2500,
        driverOptions: {retryTransientErrors: true},
      }),
    ).toEqual({
      manager: 'activity-store',
      propagation: 'REQUIRES_NEW',
      timeoutMs: 2500,
      driverOptions: {retryTransientErrors: true},
    });

    // Reject empty/whitespace manager key
    expect(() => Transactional({manager: '   '})).toThrow(TransactionError);
    // Reject non-positive or non-finite timeoutMs
    expect(() => Transactional({timeoutMs: 0})).toThrow(TransactionError);
    expect(() => Transactional({timeoutMs: -100})).toThrow(TransactionError);
    expect(() => Transactional({timeoutMs: Number.POSITIVE_INFINITY})).toThrow(
      TransactionError,
    );

    // Reject removed / unknown / invalid keys via z.strictObject
    expect(() => {
      Reflect.apply(Transactional, undefined, [{isolationLevel: 'SNAPSHOT'}]);
    }).toThrow(TransactionError);
    expect(() => {
      Reflect.apply(Transactional, undefined, [{readOnly: true}]);
    }).toThrow(TransactionError);
    expect(() => {
      Reflect.apply(Transactional, undefined, [{propagation: 'MANDATORY'}]);
    }).toThrow(TransactionError);
    expect(() => {
      Reflect.apply(Transactional, undefined, [{typoOption: 123}]);
    }).toThrow(TransactionError);
    expect(() => parseTransactionalOptions('not-an-object')).toThrow(
      TransactionError,
    );

    // Reject decorating a non-method descriptor
    const decorator = Transactional();
    expect(() =>
      decorator({}, 'notAMethod', {
        value: 42,
        writable: true,
        enumerable: true,
        configurable: true,
      }),
    ).toThrow(TransactionError);

    // Validate corrupted metadata at explorer read time
    @Injectable()
    class CorruptedProvider {
      run(): Promise<void> {
        return Promise.resolve();
      }
    }
    const runTarget: unknown = Object.getOwnPropertyDescriptor(
      CorruptedProvider.prototype,
      'run',
    )?.value;
    if (typeof runTarget !== 'function') {
      throw new Error('Expected CorruptedProvider.prototype.run');
    }
    Reflect.defineMetadata(
      TRANSACTIONAL_METHOD_METADATA,
      {timeoutMs: -5},
      runTarget,
    );

    const badModule = await Test.createTestingModule({
      imports: [TransactionModule.forRoot()],
      providers: [CorruptedProvider],
    }).compile();
    await expect(badModule.init()).rejects.toThrow(TransactionError);
    await badModule.close();

    // Validate programmatic service.run options too
    const registry = new TransactionManagerRegistry();
    registry.register(new FakeTransactionManager('default'));
    const service = new TransactionalService(registry);
    await expect(
      service.run(() => Promise.resolve('nope'), {timeoutMs: -1}),
    ).rejects.toThrow(TransactionError);
  });
});

describe('TransactionManagerRegistry & TransactionalService canonical manager keying', () => {
  it('stores AsyncLocalStorage context strictly under canonical manager.name while resolving default via registry', async () => {
    const registry = new TransactionManagerRegistry();
    const service = new TransactionalService(registry);

    expect(registry.get()).toBeUndefined();
    expect(() => registry.getOrThrow('activity-store')).toThrow(
      TransactionManagerNotFoundError,
    );

    const activityManager = new FakeTransactionManager('activity-store');
    const cleanup = registry.register(activityManager, {
      isDefault: true,
    });

    expect(registry.get()).toBe(activityManager);
    expect(registry.get('default')).toBe(activityManager);
    expect(registry.get('activity-store')).toBe(activityManager);

    // Executing via default ('default') keys AsyncLocalStorage ONLY under canonical 'activity-store'
    await service.run(async () => {
      const viaAmbientCanonical = getCurrentTransactionContext(
        'activity-store',
        isFakeTxSession,
      );
      const viaAmbientManager = getCurrentTransactionContext(
        activityManager,
        isFakeTxSession,
      );
      const viaAmbientRawDefault = getCurrentTransactionContext('default');
      const viaServiceDefault = service.getCurrentContext(
        undefined,
        isFakeTxSession,
      );
      const viaServiceCanonical = service.getCurrentContext(
        'activity-store',
        isFakeTxSession,
      );

      expect(viaAmbientCanonical?.txId).toBe('activity-store-tx-1');
      expect(viaAmbientManager).toBe(viaAmbientCanonical);
      // No duplicate multi-alias write under 'default' in raw AsyncLocalStorage!
      expect(viaAmbientRawDefault).toBeUndefined();
      // TransactionalService resolves 'default' -> canonical 'activity-store' via registry
      expect(viaServiceDefault).toBe(viaAmbientCanonical);
      expect(viaServiceCanonical).toBe(viaAmbientCanonical);
      expect(hasActiveTransaction('activity-store')).toBe(true);
      expect(service.hasActiveTransaction()).toBe(true);
      expect(service.hasActiveTransaction('activity-store')).toBe(true);

      // Nested REQUIRED targeting explicit 'activity-store' joins the SAME transaction!
      await service.run(
        () => {
          expect(
            getCurrentTransactionContext('activity-store', isFakeTxSession)
              ?.txId,
          ).toBe('activity-store-tx-1');
          return Promise.resolve();
        },
        {manager: 'activity-store', propagation: 'REQUIRED'},
      );
    });

    expect(activityManager.sessions).toHaveLength(1);
    expect(activityManager.sessions[0]?.status).toBe('committed');

    // Replacement safety: if replaced, old cleanup does not delete replacement
    const replacementManager = new FakeTransactionManager('activity-store');
    registry.register(replacementManager, {isDefault: true});
    cleanup();
    expect(registry.get('activity-store')).toBe(replacementManager);
    expect(registry.get('default')).toBe(replacementManager);

    expect(registry.unregister('activity-store')).toBe(true);
    expect(registry.get('activity-store')).toBeUndefined();
    expect(registry.get('default')).toBeUndefined();
  });

  it('implements REQUIRED and REQUIRES_NEW propagation with multi-manager isolation and independent rollback/commit', async () => {
    const registry = new TransactionManagerRegistry();
    const mongoManager = new FakeTransactionManager('activity-store');
    const pgManager = new FakeTransactionManager('postgres');
    registry.register(mongoManager, {isDefault: true});
    registry.register(pgManager);

    const tx = new TransactionalService(registry);

    await expect(
      tx.run(async () => {
        const outerMongo = getCurrentTransactionContext(
          'activity-store',
          isFakeTxSession,
        );
        outerMongo?.writes.push('outer-statement');

        // Start concurrent Postgres transaction to verify REQUIRES_NEW on Mongo preserves Postgres!
        await tx.run(
          async () => {
            const outerPg = getCurrentTransactionContext(
              'postgres',
              isFakeTxSession,
            );
            expect(outerPg?.txId).toBe('postgres-tx-1');

            // Nested REQUIRED joins active activity-store-tx-1
            await tx.run(() => {
              expect(
                tx.getCurrentContext(undefined, isFakeTxSession)?.txId,
              ).toBe('activity-store-tx-1');
              return Promise.resolve();
            });

            // REQUIRES_NEW suspends activity-store-tx-1, commits activity-store-tx-2, while keeping postgres-tx-1 active!
            await tx.run(
              () => {
                const innerMongo = getCurrentTransactionContext(
                  'activity-store',
                  isFakeTxSession,
                );
                expect(innerMongo?.txId).toBe('activity-store-tx-2');
                expect(tx.getCurrentContext(undefined, isFakeTxSession)).toBe(
                  innerMongo,
                );
                expect(
                  getCurrentTransactionContext('postgres', isFakeTxSession),
                ).toBe(outerPg);
                innerMongo?.writes.push('audit-log');
                return Promise.resolve();
              },
              {
                propagation: 'REQUIRES_NEW',
                timeoutMs: 5000,
                driverOptions: {retryTransientErrors: true},
              },
            );

            // Back in outer scope: activity-store-tx-1 is active again
            expect(tx.getCurrentContext(undefined, isFakeTxSession)?.txId).toBe(
              'activity-store-tx-1',
            );
          },
          {manager: 'postgres'},
        );

        throw new Error('Simulated domain failure after audit');
      }),
    ).rejects.toThrow('Simulated domain failure after audit');

    expect(mongoManager.sessions).toHaveLength(2);
    // Outer tx rolled back!
    expect(mongoManager.sessions[0]?.txId).toBe('activity-store-tx-1');
    expect(mongoManager.sessions[0]?.status).toBe('aborted');
    // Inner REQUIRES_NEW tx stayed committed!
    expect(mongoManager.sessions[1]?.txId).toBe('activity-store-tx-2');
    expect(mongoManager.sessions[1]?.status).toBe('committed');
    expect(mongoManager.sessions[1]?.writes).toEqual(['audit-log']);
    expect(mongoManager.sessions[1]?.options).toEqual({
      propagation: 'REQUIRES_NEW',
      timeoutMs: 5000,
      driverOptions: {retryTransientErrors: true},
    });
    // Inner postgres tx committed before outer threw
    expect(pgManager.sessions).toHaveLength(1);
    expect(pgManager.sessions[0]?.status).toBe('committed');
  });
});

describe('@Transactional method decorator & TransactionModule', () => {
  it('wraps method-level @Transactional decorators idempotently, supports self-invocation, preserves metadata, and leaves helpers/lifecycle hooks unwrapped', async () => {
    const CUSTOM_META_KEY = 'test:custom-role';
    const ALIAS_TOKEN = Symbol('ORDER_USE_CASE_ALIAS');

    @Injectable()
    class AuditService {
      @Transactional({propagation: 'REQUIRES_NEW'})
      recordAudit(entry: string): Promise<string> {
        const session = getCurrentTransactionContext(
          'activity-store',
          isFakeTxSession,
        );
        session?.writes.push(`audit:${entry}`);
        return Promise.resolve(session?.txId ?? 'none');
      }
    }

    @Injectable()
    class OrderUseCase implements OnModuleInit, OnModuleDestroy {
      public initRanOutsideTx = false;
      public destroyRanOutsideTx = false;
      private readonly prefix = 'ORD';

      constructor(private readonly auditService: AuditService) {}

      onModuleInit(): void {
        this.initRanOutsideTx = !hasActiveTransaction('activity-store');
      }

      onModuleDestroy(): void {
        this.destroyRanOutsideTx = !hasActiveTransaction('activity-store');
      }

      nonTransactionalHelper(): boolean {
        return hasActiveTransaction('activity-store');
      }

      @SetMetadata(CUSTOM_META_KEY, 'order-writer')
      @Transactional({
        manager: 'activity-store',
        timeoutMs: 3000,
        driverOptions: {source: 'order'},
      })
      async placeOrder(
        orderId: string,
        shouldFail = false,
      ): Promise<{orderTxId: string; selfTxId: string; auditTxId: string}> {
        const session = getCurrentTransactionContext(
          'activity-store',
          isFakeTxSession,
        );
        if (session === undefined) {
          throw new Error('Expected active session');
        }
        session.writes.push(`${this.prefix}:${orderId}`);

        // Self-invocation to method with REQUIRES_NEW
        const selfTxId = await this.recordInternalMetric(orderId);
        // Cross-service REQUIRES_NEW
        const auditTxId = await this.auditService.recordAudit(orderId);

        if (shouldFail) {
          throw new Error('Payment declined');
        }

        return {
          orderTxId: session.txId,
          selfTxId,
          auditTxId,
        };
      }

      @Transactional({
        manager: 'activity-store',
        propagation: 'REQUIRES_NEW',
        driverOptions: {metric: true},
      })
      recordInternalMetric(orderId: string): Promise<string> {
        const session = getCurrentTransactionContext(
          'activity-store',
          isFakeTxSession,
        );
        session?.writes.push(`metric:${this.prefix}:${orderId}`);
        return Promise.resolve(session?.txId ?? 'none');
      }

      @Transactional({manager: 'activity-store'})
      async executeRecoveringFromInnerFailure(): Promise<string | undefined> {
        const outerTx = getCurrentTransactionContext(
          'activity-store',
          isFakeTxSession,
        );
        outerTx?.writes.push('outer-before');
        try {
          await this.failingRequiresNew();
        } catch {
          // Intentionally recover from independent REQUIRES_NEW failure
        }
        outerTx?.writes.push('outer-after');
        return outerTx?.txId;
      }

      @Transactional({
        manager: 'activity-store',
        propagation: 'REQUIRES_NEW',
      })
      failingRequiresNew(): Promise<void> {
        const innerTx = getCurrentTransactionContext(
          'activity-store',
          isFakeTxSession,
        );
        innerTx?.writes.push('inner-doomed');
        return Promise.reject(new Error('Inner independent tx failed'));
      }
    }

    const moduleRef = await Test.createTestingModule({
      imports: [
        // Import twice intentionally to verify idempotent wrapping!
        TransactionModule.forRoot({isGlobal: true}),
        TransactionModule.forRoot({isGlobal: true}),
      ],
      providers: [
        AuditService,
        OrderUseCase,
        // Alias pointing to exact same instance to verify WeakSet idempotency
        {
          provide: ALIAS_TOKEN,
          useExisting: OrderUseCase,
        },
      ],
    }).compile();

    const registry = moduleRef.get(TransactionManagerRegistry);
    const manager = new FakeTransactionManager('activity-store');
    registry.register(manager, {isDefault: true});

    await moduleRef.init();

    try {
      const useCase = moduleRef.get(OrderUseCase);
      const reflector = moduleRef.get(Reflector);

      // Lifecycle hook & undecorated helper method were NOT wrapped in a transaction
      expect(useCase.initRanOutsideTx).toBe(true);
      expect(useCase.nonTransactionalHelper()).toBe(false);
      expect(manager.sessions).toHaveLength(0);

      // Preserves method .name and custom @SetMetadata keys on wrapped own property (zero `as` cast!)
      const desc = Object.getOwnPropertyDescriptor(useCase, 'placeOrder');
      const wrappedPlaceOrder: unknown = desc?.value;
      expect(typeof wrappedPlaceOrder).toBe('function');
      if (typeof wrappedPlaceOrder !== 'function') {
        throw new Error('Expected wrapped placeOrder to be a function');
      }
      expect(wrappedPlaceOrder.name).toBe('placeOrder');
      expect(reflector.get<string>(CUSTOM_META_KEY, wrappedPlaceOrder)).toBe(
        'order-writer',
      );

      // Commit flow + self-invocation REQUIRES_NEW + peer REQUIRES_NEW
      const result = await useCase.placeOrder('100', false);
      expect(result).toEqual({
        orderTxId: 'activity-store-tx-1',
        selfTxId: 'activity-store-tx-2',
        auditTxId: 'activity-store-tx-3',
      });
      // Exactly 3 transactions (no double-wrapping despite duplicate TransactionModule & useExisting!)
      expect(manager.sessions).toHaveLength(3);
      expect(manager.sessions[0]?.status).toBe('committed');
      expect(manager.sessions[0]?.options).toEqual({
        propagation: 'REQUIRED',
        timeoutMs: 3000,
        driverOptions: {source: 'order'},
      });

      expect(manager.sessions[1]?.status).toBe('committed');
      expect(manager.sessions[1]?.options).toEqual({
        propagation: 'REQUIRES_NEW',
        driverOptions: {metric: true},
      });
      expect(manager.sessions[1]?.writes).toEqual(['metric:ORD:100']);

      expect(manager.sessions[2]?.status).toBe('committed');
      expect(manager.sessions[2]?.writes).toEqual(['audit:100']);

      // Rollback flow: outer rolls back while inner REQUIRES_NEW transactions stay committed
      await expect(useCase.placeOrder('200', true)).rejects.toThrow(
        'Payment declined',
      );
      expect(manager.sessions).toHaveLength(6);
      expect(manager.sessions[3]?.status).toBe('aborted');
      expect(manager.sessions[4]?.status).toBe('committed');
      expect(manager.sessions[5]?.status).toBe('committed');

      // Outer REQUIRED survives caught inner REQUIRES_NEW failure
      const recoveredTxId = await useCase.executeRecoveringFromInnerFailure();
      expect(recoveredTxId).toBe('activity-store-tx-7');
      expect(manager.sessions).toHaveLength(8);
      expect(manager.sessions[6]?.status).toBe('committed');
      expect(manager.sessions[6]?.writes).toEqual([
        'outer-before',
        'outer-after',
      ]);
      expect(manager.sessions[7]?.status).toBe('aborted');
      expect(manager.sessions[7]?.writes).toEqual(['inner-doomed']);
    } finally {
      await moduleRef.close();
    }
  });
});
