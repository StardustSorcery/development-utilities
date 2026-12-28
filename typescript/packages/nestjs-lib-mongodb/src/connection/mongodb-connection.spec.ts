import {runWithTransactionContext} from '@stardustsorcery/nestjs-lib-common';
import type {Document} from 'mongodb';
import {describe, expect, it} from 'vitest';
import {createMockMongoClientHarness} from '../__tests__/mongodb-harness.test.js';
import * as connectionExports from './index.js';
import {
  DEFAULT_MONGODB_CONNECTION_NAME,
  MONGODB_CLIENT_TOKEN,
  MONGODB_CONNECTION_TOKEN,
  MONGODB_DB_TOKEN,
  MongodbConnection,
  createMongodbClientToken,
  createMongodbCollectionToken,
  createMongodbConnectionToken,
  createMongodbDbToken,
  createSessionAwareCollectionProxy,
} from './index.js';

function createTestConnection(connectionName?: string) {
  const harness = createMockMongoClientHarness();
  const connection = new MongodbConnection(
    harness.client,
    harness.db,
    connectionName,
  );
  return {connection, harness};
}

describe('MongoDB cross-realm DI tokens', () => {
  it('builds deterministic Symbol.for tokens for default and named connections, validates names, and omits deleted transaction-manager tokens', () => {
    expect(DEFAULT_MONGODB_CONNECTION_NAME).toBe('default');
    expect(createMongodbClientToken()).toBe(MONGODB_CLIENT_TOKEN);
    expect(createMongodbClientToken('default')).toBe(MONGODB_CLIENT_TOKEN);
    expect(createMongodbClientToken('activity')).toBe(
      Symbol.for('@stardustsorcery/nestjs-lib-mongodb/client:activity'),
    );

    expect(createMongodbDbToken()).toBe(MONGODB_DB_TOKEN);
    expect(createMongodbDbToken('activity')).toBe(
      Symbol.for('@stardustsorcery/nestjs-lib-mongodb/db:activity'),
    );

    expect(createMongodbConnectionToken()).toBe(MONGODB_CONNECTION_TOKEN);
    expect(createMongodbConnectionToken('activity')).toBe(
      Symbol.for('@stardustsorcery/nestjs-lib-mongodb/connection:activity'),
    );

    expect(createMongodbCollectionToken('activities')).toBe(
      Symbol.for(
        '@stardustsorcery/nestjs-lib-mongodb/collection:default/activities',
      ),
    );
    expect(createMongodbCollectionToken('activities', 'activity-store')).toBe(
      Symbol.for(
        '@stardustsorcery/nestjs-lib-mongodb/collection:activity-store/activities',
      ),
    );

    expect('MONGODB_TRANSACTION_MANAGER_TOKEN' in connectionExports).toBe(
      false,
    );
    expect('createMongodbTransactionManagerToken' in connectionExports).toBe(
      false,
    );
    expect('InjectMongodbTransactionManager' in connectionExports).toBe(false);

    expect(() => createMongodbClientToken('   ')).toThrow(RangeError);
    expect(() => createMongodbCollectionToken('')).toThrow(RangeError);
    expect(() => createMongodbCollectionToken('bad$name')).toThrow(RangeError);
  });
});

describe('MongodbConnection', () => {
  it('exposes client, db, databaseName, typed collection lookup, rawCollection, and ping with timeout & AbortSignal (without withTransaction)', async () => {
    const {connection, harness} = createTestConnection('activity-store');

    expect(connection.connectionName).toBe('activity-store');
    expect(connection.databaseName).toBe('vtuber_database_activity_store');
    expect(connection.currentSession).toBeUndefined();
    expect('withTransaction' in connection).toBe(false);

    const rawCol = connection.rawCollection<{_id: string}>('activities');
    const col = connection.collection<{_id: string}>('activities');
    expect(col).not.toBe(rawCol);
    expect(col.collectionName).toBe('activities');
    expect(col.dbName).toBe('vtuber_database_activity_store');
    expect(col.namespace).toBe('vtuber_database_activity_store.activities');
    expect(harness.collectionSpy).toHaveBeenCalledWith('activities');

    await connection.ping();
    expect(harness.commandSpy).toHaveBeenCalledWith({ping: 1});

    await connection.ping({timeoutMs: 500});
    const lastPingArgs = harness.commandSpy.mock.lastCall;
    expect(lastPingArgs?.[0]).toEqual({ping: 1});
    expect(lastPingArgs?.[1]?.signal).toBeInstanceOf(AbortSignal);

    const externalController = new AbortController();
    await connection.ping({timeoutMs: 500, signal: externalController.signal});
    const combinedPingArgs = harness.commandSpy.mock.lastCall;
    expect(combinedPingArgs?.[1]?.signal).toBeInstanceOf(AbortSignal);

    expect(() => connection.collection('  ')).toThrow(RangeError);
    expect(() => connection.rawCollection('  ')).toThrow(RangeError);
    await expect(connection.ping({timeoutMs: 0})).rejects.toThrow(RangeError);
    await expect(connection.ping({timeoutMs: -50})).rejects.toThrow(RangeError);
    await expect(connection.ping({timeoutMs: Number.NaN})).rejects.toThrow(
      RangeError,
    );
    await expect(
      connection.ping({timeoutMs: Number.POSITIVE_INFINITY}),
    ).rejects.toThrow(RangeError);
  });

  it('narrows currentSession safely without casts and returns undefined for non-ClientSession contexts', async () => {
    const {connection, harness} = createTestConnection('activity-store');
    const validSession = harness.createSession().session;

    await runWithTransactionContext(
      'activity-store',
      validSession,
      async () => {
        await Promise.resolve();
        expect(connection.currentSession).toBe(validSession);
      },
    );

    await runWithTransactionContext(
      'activity-store',
      {notAMongoSession: true},
      async () => {
        await Promise.resolve();
        expect(connection.currentSession).toBeUndefined();
      },
    );
  });

  it('auto-injects ambient ClientSession into 2-arg, 3-arg (including aggregation-pipeline Array updates!), and distinct Collection methods without corrupting non-plain objects', async () => {
    const {connection, harness} = createTestConnection('activity-store');
    const otherConnection = createTestConnection('analytics').connection;

    interface StatementDoc {
      _id: string;
      actor: string;
      count: number;
    }

    const raw = connection.rawCollection<StatementDoc>('statements');
    const col = createSessionAwareCollectionProxy(
      raw,
      () => connection.currentSession,
    );
    const otherCol = otherConnection.collection<{_id: string}>('events');
    const record = harness.collections.get('statements');
    if (record === undefined) {
      throw new Error('Expected collection record "statements" to exist');
    }

    // Outside @Transactional: no session injected
    await col.insertOne({_id: '1', actor: 'alice', count: 1});
    expect(record.insertOne).toHaveBeenLastCalledWith({
      _id: '1',
      actor: 'alice',
      count: 1,
    });

    const activeSession = harness.createSession().session;
    const explicitSession = harness.createSession().session;

    await runWithTransactionContext(
      'activity-store',
      activeSession,
      async () => {
        expect(connection.currentSession).toBe(activeSession);
        expect(otherConnection.currentSession).toBeUndefined();

        await otherCol.insertOne({_id: 'e-1'});

        // 1) All 10 2-arg methods (arg1, options?)
        await col.insertOne({_id: '2', actor: 'bob', count: 2});
        expect(record.insertOne).toHaveBeenLastCalledWith(
          {_id: '2', actor: 'bob', count: 2},
          {session: activeSession},
        );

        await col.insertMany([{_id: '3', actor: 'carol', count: 3}], {
          ordered: false,
        });
        expect(record.insertMany).toHaveBeenLastCalledWith(
          [{_id: '3', actor: 'carol', count: 3}],
          {ordered: false, session: activeSession},
        );

        await col.deleteOne({_id: '2'});
        expect(record.deleteOne).toHaveBeenLastCalledWith(
          {_id: '2'},
          {session: activeSession},
        );

        await col.deleteMany({actor: 'bob'}, {comment: 'cleanup'});
        expect(record.deleteMany).toHaveBeenLastCalledWith(
          {actor: 'bob'},
          {comment: 'cleanup', session: activeSession},
        );

        await expect(
          col.bulkWrite([{deleteOne: {filter: {_id: '3'}}}]),
        ).rejects.toThrow('mock-bulk-write-intercepted');
        expect(record.bulkWrite).toHaveBeenLastCalledWith(
          [{deleteOne: {filter: {_id: '3'}}}],
          {session: activeSession},
        );

        await col.findOne({_id: '1'}, {projection: {actor: 1}});
        expect(record.findOne).toHaveBeenLastCalledWith(
          {_id: '1'},
          {projection: {actor: 1}, session: activeSession},
        );

        col.find();
        expect(record.find).toHaveBeenLastCalledWith(undefined, {
          session: activeSession,
        });

        col.aggregate([{$match: {actor: 'alice'}}]);
        expect(record.aggregate).toHaveBeenLastCalledWith(
          [{$match: {actor: 'alice'}}],
          {session: activeSession},
        );

        await col.countDocuments({actor: 'alice'});
        expect(record.countDocuments).toHaveBeenLastCalledWith(
          {actor: 'alice'},
          {session: activeSession},
        );

        await col.findOneAndDelete({_id: '1'});
        expect(record.findOneAndDelete).toHaveBeenLastCalledWith(
          {_id: '1'},
          {session: activeSession},
        );

        // 2) All 5 3-arg methods (arg1, arg2, options?), INCLUDING aggregation-pipeline Array updates!
        await col.updateOne({_id: '1'}, {$inc: {count: 1}}, {upsert: true});
        expect(record.updateOne).toHaveBeenLastCalledWith(
          {_id: '1'},
          {$inc: {count: 1}},
          {upsert: true, session: activeSession},
        );

        // Aggregation-pipeline Array update: updateOne(filter, [{ $set: { count: 99 } }])
        const pipelineUpdate = [{$set: {count: 99}}];
        await col.updateOne({_id: '1'}, pipelineUpdate);
        const lastUpdateCall = record.updateOne.mock.lastCall;
        expect(lastUpdateCall?.[0]).toEqual({_id: '1'});
        expect(Array.isArray(lastUpdateCall?.[1])).toBe(true);
        expect(lastUpdateCall?.[1]).toEqual([{$set: {count: 99}}]);
        expect(lastUpdateCall?.[2]).toEqual({session: activeSession});

        await col.updateMany({actor: 'alice'}, [{$set: {count: 0}}]);
        const lastUpdateManyCall = record.updateMany.mock.lastCall;
        expect(Array.isArray(lastUpdateManyCall?.[1])).toBe(true);
        expect(lastUpdateManyCall?.[1]).toEqual([{$set: {count: 0}}]);
        expect(lastUpdateManyCall?.[2]).toEqual({session: activeSession});

        await col.replaceOne({_id: '1'}, {actor: 'alice', count: 10});
        expect(record.replaceOne).toHaveBeenLastCalledWith(
          {_id: '1'},
          {actor: 'alice', count: 10},
          {session: activeSession},
        );

        await col.findOneAndUpdate({_id: '1'}, [{$set: {count: 20}}], {
          returnDocument: 'after',
        });
        expect(record.findOneAndUpdate).toHaveBeenLastCalledWith(
          {_id: '1'},
          [{$set: {count: 20}}],
          {returnDocument: 'after', session: activeSession},
        );

        await col.findOneAndReplace({_id: '1'}, {actor: 'alice', count: 30});
        expect(record.findOneAndReplace).toHaveBeenLastCalledWith(
          {_id: '1'},
          {actor: 'alice', count: 30},
          {session: activeSession},
        );

        // Non-plain object (e.g. Array or Date) in options slot must NEVER be spread into { '0': ..., session }
        const untypedInsertOne: unknown = Reflect.get(col, 'insertOne', col);
        if (typeof untypedInsertOne !== 'function') {
          throw new Error('Expected col.insertOne to be a function');
        }
        const arrayInOptionsSlot = ['unexpected-array-arg'];
        await Reflect.apply(untypedInsertOne, col, [
          {_id: 'arr-slot', actor: 'guard', count: 1},
          arrayInOptionsSlot,
        ]);
        const arraySlotCall = record.insertOne.mock.lastCall;
        expect(Array.isArray(arraySlotCall?.[1])).toBe(true);
        expect(arraySlotCall?.[1]).toBe(arrayInOptionsSlot);

        // 3) distinct(key, filter?, options?) defaults filter to {} when omitted
        await col.distinct('actor');
        expect(record.distinct).toHaveBeenLastCalledWith(
          'actor',
          {},
          {session: activeSession},
        );

        await col.distinct(
          'actor',
          {count: {$gt: 0}},
          {comment: 'active-actors'},
        );
        expect(record.distinct).toHaveBeenLastCalledWith(
          'actor',
          {count: {$gt: 0}},
          {comment: 'active-actors', session: activeSession},
        );

        // 4) Explicit options.session is never overwritten
        await col.insertOne(
          {_id: '99', actor: 'override', count: 1},
          {session: explicitSession},
        );
        expect(record.insertOne).toHaveBeenLastCalledWith(
          {_id: '99', actor: 'override', count: 1},
          {session: explicitSession},
        );

        // 5) Non-session methods pass through untouched with `this` bound to rawCollection
        const estRes = await col.estimatedDocumentCount();
        expect(estRes).toBe(42);
        expect(record.estimatedDocumentCount).toHaveBeenCalledWith();
        expect(record.thisRefs.get('estimatedDocumentCount')).toBe(raw);

        const idxRes = await col.indexes();
        expect(idxRes).toEqual([{v: 2, key: {_id: 1}, name: '_id_'}]);
        expect(record.indexes).toHaveBeenCalledWith();
        expect(record.thisRefs.get('indexes')).toBe(raw);

        const existsRes = await col.indexExists('actor_1');
        expect(existsRes).toBe(true);
        expect(record.indexExists).toHaveBeenCalledWith('actor_1');
        expect(record.thisRefs.get('indexExists')).toBe(raw);
      },
    );
  });

  it('rejects ping when db.command returns non-ok, times out, external signal aborts, or connection is closed', async () => {
    const {connection, harness} = createTestConnection();

    harness.commandSpy.mockResolvedValueOnce({ok: 0});
    await expect(connection.ping()).rejects.toThrow(/ok=0/);

    let capturedSignal: AbortSignal | undefined;
    harness.commandSpy.mockImplementationOnce(
      (_cmd: Document, opts?: {signal?: AbortSignal}) => {
        capturedSignal = opts?.signal;
        return new Promise<Document>(() => {
          // Simulates hung socket
        });
      },
    );

    await expect(connection.ping({timeoutMs: 25})).rejects.toThrow(
      /timed out after 25ms/,
    );
    expect(capturedSignal?.aborted).toBe(true);

    const externalAbort = new AbortController();
    harness.commandSpy.mockImplementationOnce(
      (_cmd: Document, opts?: {signal?: AbortSignal}) =>
        new Promise<Document>((_resolve, reject) => {
          opts?.signal?.addEventListener(
            'abort',
            () => {
              reject(new Error('aborted-by-caller'));
            },
            {once: true},
          );
        }),
    );
    const pendingPing = connection.ping({
      timeoutMs: 5000,
      signal: externalAbort.signal,
    });
    externalAbort.abort(new Error('caller cancelled'));
    await expect(pendingPing).rejects.toThrow('aborted-by-caller');

    await connection.close();
    expect(connection.isClosed()).toBe(true);
    await expect(connection.ping()).rejects.toThrow(/already closed/);
  });

  it('closes MongoClient idempotently across concurrent and repeated calls', async () => {
    const {connection, harness} = createTestConnection();

    await Promise.all([
      connection.close(),
      connection.close(),
      connection.close(),
    ]);
    await connection.close();

    expect(harness.closeSpy).toHaveBeenCalledTimes(1);
    expect(connection.isClosed()).toBe(true);
  });
});
