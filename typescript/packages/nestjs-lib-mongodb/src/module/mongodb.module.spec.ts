import {randomUUID} from 'node:crypto';
import {Injectable, Module} from '@nestjs/common';
import {Test} from '@nestjs/testing';
import {
  ConfigModule,
  TransactionManagerRegistry,
  TransactionModule,
  Transactional,
} from '@stardustsorcery/nestjs-lib-common';
import type {Collection, Db, MongoClient, MongoClientOptions} from 'mongodb';
import {describe, expect, it} from 'vitest';
import {createMockMongoClientHarness} from '../__tests__/mongodb-harness.test.js';
import {
  InjectMongodbClient,
  InjectMongodbCollection,
  InjectMongodbConnection,
  InjectMongodbDb,
  MongodbConnection,
} from '../connection/index.js';
import {MongodbConfigError} from '../env/index.js';
import {
  MongodbModule,
  type MongodbOptions,
  type MongodbOptionsFactory,
} from './index.js';

describe('MongodbModule', () => {
  it('registers default connection via forRoot, connects on init, provides forFeature collections, and closes idempotently on shutdown (standalone without TransactionModule)', async () => {
    const harness = createMockMongoClientHarness('vtuber_activity_store');
    const factoryCalls: {uri: string; options: MongoClientOptions}[] = [];

    @Injectable()
    class ActivityRepository {
      constructor(
        @InjectMongodbClient() readonly client: MongoClient,
        @InjectMongodbDb() readonly db: Db,
        @InjectMongodbConnection() readonly connection: MongodbConnection,
        @InjectMongodbCollection('activities')
        readonly activities: Collection,
        @InjectMongodbCollection('audit_logs')
        readonly auditLogs: Collection,
      ) {}
    }

    const moduleRef = await Test.createTestingModule({
      imports: [
        MongodbModule.forRoot({
          uri: 'mongodb://localhost:27017/vtuber_activity_store',
          clientOptions: {appName: 'unit-test'},
          pingOnInit: true,
          pingTimeoutMs: 1000,
          isGlobal: true,
          clientFactory: (uri, options) => {
            factoryCalls.push({uri, options});
            return harness.client;
          },
        }),
        MongodbModule.forFeature([
          'activities',
          {name: 'audit_logs', options: {ignoreUndefined: true}},
        ]),
      ],
      providers: [ActivityRepository],
    }).compile();

    expect(harness.connectSpy).not.toHaveBeenCalled();

    await moduleRef.init();

    expect(factoryCalls).toEqual([
      {
        uri: 'mongodb://localhost:27017/vtuber_activity_store',
        options: {appName: 'unit-test'},
      },
    ]);
    expect(harness.connectSpy).toHaveBeenCalledTimes(1);
    expect(harness.commandSpy).toHaveBeenCalledTimes(1);

    const repo = moduleRef.get(ActivityRepository);
    expect(repo.client).toBe(harness.client);
    expect(repo.db.databaseName).toBe('vtuber_activity_store');
    expect(repo.connection.databaseName).toBe('vtuber_activity_store');
    expect(repo.activities.collectionName).toBe('activities');
    expect(repo.auditLogs.collectionName).toBe('audit_logs');

    await moduleRef.close();
    expect(harness.closeSpy).toHaveBeenCalledTimes(1);
  });

  it('supports forRootFromConfig injecting ConfigService directly as single DI token', async () => {
    const harness = createMockMongoClientHarness('vtuber_activity_store');
    const factoryCalls: {uri: string; options: MongoClientOptions}[] = [];
    const testPassword = randomUUID();

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          env: {
            ACTIVITY_STORE_MONGODB_HOST: 'mongo.example.com',
            ACTIVITY_STORE_MONGODB_PORT: '27017',
            ACTIVITY_STORE_MONGODB_DATABASE: 'vtuber_activity_store',
            ACTIVITY_STORE_MONGODB_USERNAME: 'vtdb',
            ACTIVITY_STORE_MONGODB_PASSWORD: testPassword,
            ACTIVITY_STORE_MONGODB_REPLICA_SET: 'rs0',
          },
        }),
        MongodbModule.forRootFromConfig({
          connectionName: 'activity-store',
          isGlobal: true,
          prefix: 'ACTIVITY_STORE_MONGODB',
          connectOnInit: false,
          clientFactory: (uri, options) => {
            factoryCalls.push({uri, options});
            return harness.client;
          },
        }),
      ],
    }).compile();

    await moduleRef.init();

    expect(factoryCalls).toEqual([
      {
        uri: 'mongodb://mongo.example.com:27017/vtuber_activity_store',
        options: {
          auth: {username: 'vtdb', password: testPassword},
          replicaSet: 'rs0',
        },
      },
    ]);

    await moduleRef.close();
  });

  it('integrates seamlessly with TransactionModule + @Transactional() and preserves aggregation-pipeline Array updates inside transactions', async () => {
    const harness = createMockMongoClientHarness('vtuber_activity_store');

    @Injectable()
    class StatementRepository {
      constructor(
        @InjectMongodbCollection('statements', 'activity-store')
        private readonly statements: Collection<{_id: string; verb: string}>,
      ) {}

      async insert(doc: {_id: string; verb: string}): Promise<void> {
        await this.statements.insertOne(doc);
      }
    }

    @Injectable()
    class TransactionLogRepository {
      constructor(
        @InjectMongodbCollection('transactions', 'activity-store')
        private readonly transactions: Collection<{
          _id: string;
          status: string;
        }>,
      ) {}

      async markCommittedWithPipeline(id: string): Promise<void> {
        await this.transactions.updateOne({_id: id}, [
          {$set: {status: 'committed'}},
        ]);
      }
    }

    @Injectable()
    class AuditService {
      constructor(
        @InjectMongodbCollection('audits', 'activity-store')
        private readonly audits: Collection<{_id: string; note: string}>,
      ) {}

      @Transactional({propagation: 'REQUIRES_NEW'})
      async recordIndependentAudit(id: string, note: string): Promise<void> {
        await this.audits.insertOne({_id: id, note});
      }
    }

    @Injectable()
    class CommitActivityUseCase {
      constructor(
        private readonly statementRepo: StatementRepository,
        private readonly txLogRepo: TransactionLogRepository,
        private readonly auditService: AuditService,
      ) {}

      @Transactional()
      async commitSuccess(id: string): Promise<void> {
        await this.statementRepo.insert({_id: id, verb: 'completed'});
        await this.txLogRepo.markCommittedWithPipeline(id);
      }

      @Transactional()
      async commitWithFailureAfterAudit(id: string): Promise<void> {
        await this.statementRepo.insert({_id: id, verb: 'attempted'});
        await this.auditService.recordIndependentAudit(id, 'attempt-logged');
        throw new Error('domain invariant violated');
      }
    }

    const moduleRef = await Test.createTestingModule({
      imports: [
        TransactionModule.forRoot({isGlobal: true}),
        MongodbModule.forRoot({
          connectionName: 'activity-store',
          isDefaultTransactionManager: true,
          isGlobal: true,
          connectOnInit: false,
          uri: 'mongodb://localhost:27017/vtuber_activity_store',
          clientFactory: () => harness.client,
        }),
        MongodbModule.forFeature(
          ['statements', 'transactions', 'audits'],
          'activity-store',
        ),
      ],
      providers: [
        StatementRepository,
        TransactionLogRepository,
        AuditService,
        CommitActivityUseCase,
      ],
    }).compile();

    await moduleRef.init();

    const registry = moduleRef.get(TransactionManagerRegistry);
    expect(registry.has('activity-store')).toBe(true);
    expect(registry.has('default')).toBe(true);
    expect(registry.get('default')?.name).toBe('activity-store');

    const useCase = moduleRef.get(CommitActivityUseCase);

    await useCase.commitSuccess('act-1');

    expect(harness.connectSpy).toHaveBeenCalledTimes(1);
    expect(harness.sessions).toHaveLength(1);
    const firstSession = harness.sessions[0];
    if (firstSession === undefined) {
      throw new Error('Expected firstSession to be recorded');
    }
    expect(firstSession.startTransactionSpy).toHaveBeenCalledTimes(1);
    expect(firstSession.commitTransactionSpy).toHaveBeenCalledTimes(1);
    expect(firstSession.abortTransactionSpy).not.toHaveBeenCalled();
    expect(firstSession.endSessionSpy).toHaveBeenCalledTimes(1);

    expect(
      harness.collections.get('statements')?.insertOne,
    ).toHaveBeenCalledWith(
      {_id: 'act-1', verb: 'completed'},
      {session: firstSession.session},
    );

    const txUpdateCall =
      harness.collections.get('transactions')?.updateOne.mock.lastCall;
    expect(txUpdateCall?.[0]).toEqual({_id: 'act-1'});
    expect(Array.isArray(txUpdateCall?.[1])).toBe(true);
    expect(txUpdateCall?.[1]).toEqual([{$set: {status: 'committed'}}]);
    expect(txUpdateCall?.[2]).toEqual({session: firstSession.session});

    await expect(useCase.commitWithFailureAfterAudit('act-2')).rejects.toThrow(
      'domain invariant violated',
    );

    expect(harness.sessions).toHaveLength(3);
    const outerSession = harness.sessions[1];
    const innerAuditSession = harness.sessions[2];
    if (outerSession === undefined || innerAuditSession === undefined) {
      throw new Error('Expected outerSession and innerAuditSession');
    }

    expect(
      harness.collections.get('statements')?.insertOne,
    ).toHaveBeenLastCalledWith(
      {_id: 'act-2', verb: 'attempted'},
      {session: outerSession.session},
    );
    expect(
      harness.collections.get('audits')?.insertOne,
    ).toHaveBeenLastCalledWith(
      {_id: 'act-2', note: 'attempt-logged'},
      {session: innerAuditSession.session},
    );

    expect(innerAuditSession.commitTransactionSpy).toHaveBeenCalledTimes(1);
    expect(innerAuditSession.abortTransactionSpy).not.toHaveBeenCalled();
    expect(outerSession.commitTransactionSpy).not.toHaveBeenCalled();
    expect(outerSession.abortTransactionSpy).toHaveBeenCalledTimes(1);

    await moduleRef.close();
    expect(registry.has('activity-store')).toBe(false);
    expect(registry.has('default')).toBe(false);
  });

  it('supports connectOnInit: false and cleans up open client if pingOnInit fails during startup', async () => {
    const lazyHarness = createMockMongoClientHarness('lazy_db');
    const lazyModule = await Test.createTestingModule({
      imports: [
        MongodbModule.forRoot({
          uri: 'mongodb://localhost:27017',
          databaseName: 'lazy_db',
          connectOnInit: false,
          clientFactory: () => lazyHarness.client,
        }),
      ],
    }).compile();

    await lazyModule.init();
    expect(lazyHarness.connectSpy).not.toHaveBeenCalled();
    await lazyModule.close();
    expect(lazyHarness.closeSpy).toHaveBeenCalledTimes(1);

    const failingHarness = createMockMongoClientHarness('fail_db');
    failingHarness.commandSpy.mockRejectedValueOnce(new Error('auth failed'));

    const failingModule = await Test.createTestingModule({
      imports: [
        MongodbModule.forRoot({
          uri: 'mongodb://localhost:27017/fail_db',
          pingOnInit: true,
          clientFactory: () => failingHarness.client,
        }),
      ],
    }).compile();

    await expect(failingModule.init()).rejects.toThrow('auth failed');
    expect(failingHarness.connectSpy).toHaveBeenCalledTimes(1);
    expect(failingHarness.closeSpy).toHaveBeenCalledTimes(1);
  });

  it('supports multiple named connections via forRootAsync (useFactory, useClass, useExisting) without options token collision', async () => {
    const activityHarness = createMockMongoClientHarness('activity_store');
    const analyticsHarness = createMockMongoClientHarness('analytics_store');
    const archiveHarness = createMockMongoClientHarness('archive_store');

    @Injectable()
    class AnalyticsOptionsService implements MongodbOptionsFactory {
      createMongodbOptions(): MongodbOptions {
        return {
          uri: 'mongodb://analytics-db.example.com:27017/analytics_store',
          clientFactory: () => analyticsHarness.client,
        };
      }
    }

    @Injectable()
    class ArchiveOptionsService implements MongodbOptionsFactory {
      createMongodbOptions(): Promise<MongodbOptions> {
        return Promise.resolve({
          uri: 'mongodb://archive-db.example.com:27017',
          databaseName: 'archive_store',
          clientFactory: () => archiveHarness.client,
        });
      }
    }

    @Module({
      providers: [ArchiveOptionsService],
      exports: [ArchiveOptionsService],
    })
    class ArchiveConfigModule {}

    const URI_CONFIG_TOKEN = Symbol('URI_CONFIG_TOKEN');

    @Injectable()
    class MultiStoreConsumer {
      constructor(
        @InjectMongodbConnection('activity')
        readonly activityConn: MongodbConnection,
        @InjectMongodbConnection('analytics')
        readonly analyticsConn: MongodbConnection,
        @InjectMongodbConnection('archive')
        readonly archiveConn: MongodbConnection,
        @InjectMongodbCollection('events', 'activity')
        readonly activityEvents: Collection,
        @InjectMongodbCollection('events', 'analytics')
        readonly analyticsEvents: Collection,
      ) {}
    }

    const moduleRef = await Test.createTestingModule({
      imports: [
        MongodbModule.forRootAsync({
          connectionName: 'activity',
          isGlobal: true,
          extraProviders: [
            {
              provide: URI_CONFIG_TOKEN,
              useValue:
                'mongodb://activity-db.example.com:27017/activity_store',
            },
          ],
          inject: [URI_CONFIG_TOKEN],
          useFactory: (uri: string) => ({
            uri,
            clientFactory: () => activityHarness.client,
          }),
        }),
        MongodbModule.forRootAsync({
          connectionName: 'analytics',
          isGlobal: true,
          useClass: AnalyticsOptionsService,
        }),
        MongodbModule.forRootAsync({
          connectionName: 'archive',
          isGlobal: true,
          imports: [ArchiveConfigModule],
          useExisting: ArchiveOptionsService,
        }),
        MongodbModule.forFeature(['events'], 'activity'),
        MongodbModule.forFeature(['events'], 'analytics'),
      ],
      providers: [MultiStoreConsumer],
    }).compile();

    await moduleRef.init();

    const consumer = moduleRef.get(MultiStoreConsumer);
    expect(consumer.activityConn.databaseName).toBe('activity_store');
    expect(consumer.analyticsConn.databaseName).toBe('analytics_store');
    expect(consumer.archiveConn.databaseName).toBe('archive_store');
    expect(consumer.activityConn.client).toBe(activityHarness.client);
    expect(consumer.analyticsConn.client).toBe(analyticsHarness.client);
    expect(consumer.archiveConn.client).toBe(archiveHarness.client);
    expect(consumer.activityEvents).not.toBe(consumer.analyticsEvents);

    await moduleRef.close();
    expect(activityHarness.closeSpy).toHaveBeenCalledTimes(1);
    expect(analyticsHarness.closeSpy).toHaveBeenCalledTimes(1);
    expect(archiveHarness.closeSpy).toHaveBeenCalledTimes(1);
  });

  it('validates invalid forRoot, forRootAsync, forRootFromConfig, and forFeature options eagerly', async () => {
    expect(() =>
      MongodbModule.forRoot({
        uri: 'mongodb://localhost:27017',
      }),
    ).toThrow(MongodbConfigError);

    expect(() =>
      MongodbModule.forRoot({
        uri: 'mongodb://localhost:27017/test_db',
        pingTimeoutMs: -1,
      }),
    ).toThrow(RangeError);

    expect(() =>
      MongodbModule.forRootFromConfig({
        pingTimeoutMs: 0,
      }),
    ).toThrow(RangeError);

    expect(() => MongodbModule.forRootAsync({})).toThrow(
      'MongodbModule.forRootAsync requires exactly one of "useFactory", "useClass", or "useExisting".',
    );

    @Injectable()
    class DummyFactory implements MongodbOptionsFactory {
      createMongodbOptions(): MongodbOptions {
        return {uri: 'mongodb://localhost:27017/db'};
      }
    }

    expect(() =>
      MongodbModule.forRootAsync({
        useFactory: () => ({uri: 'mongodb://localhost:27017/db'}),
        useClass: DummyFactory,
      }),
    ).toThrow(/exactly one of/);

    expect(() =>
      MongodbModule.forFeature(['activities', 'activities']),
    ).toThrow(/Duplicate MongoDB collection/);

    await expect(
      Test.createTestingModule({
        imports: [MongodbModule.forRootFromConfig()],
      }).compile(),
    ).rejects.toThrow(MongodbConfigError);
  });
});
