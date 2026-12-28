import {
  MongoClient,
  ObjectId,
  type ClientSession,
  type ClientSessionOptions,
  type Collection,
  type CollectionOptions,
  type Db,
  type DeleteOptions,
  type Document,
  type Filter,
  type FindOneAndDeleteOptions,
  type FindOneAndReplaceOptions,
  type FindOneAndUpdateOptions,
  type FindOptions,
  type IndexDescriptionInfo,
  type InsertManyResult,
  type InsertOneOptions,
  type InsertOneResult,
  type OptionalUnlessRequiredId,
  type ReplaceOptions,
  type TransactionOptions,
  type UpdateFilter,
  type UpdateOptions,
  type UpdateResult,
  type WithoutId,
} from 'mongodb';
import {vi, type Mock, type MockInstance} from 'vitest';

export interface SpiedSessionRecord {
  readonly id: string;
  readonly options: ClientSessionOptions | undefined;
  readonly session: ClientSession;
  readonly startTransactionSpy: MockInstance<ClientSession['startTransaction']>;
  readonly commitTransactionSpy: MockInstance<
    ClientSession['commitTransaction']
  >;
  readonly abortTransactionSpy: MockInstance<ClientSession['abortTransaction']>;
  readonly endSessionSpy: MockInstance<ClientSession['endSession']>;
  readonly inTransactionSpy: MockInstance<ClientSession['inTransaction']>;
  readonly withTransactionSpy: MockInstance<ClientSession['withTransaction']>;
  setActive(active: boolean): void;
}

export interface SpiedCollectionRecord {
  readonly name: string;
  readonly options: CollectionOptions | undefined;
  readonly rawInstances: Collection[];
  readonly thisRefs: Map<string, unknown>;
  readonly insertOne: Mock<(...args: unknown[]) => void>;
  readonly insertMany: Mock<(...args: unknown[]) => void>;
  readonly deleteOne: Mock<(...args: unknown[]) => void>;
  readonly deleteMany: Mock<(...args: unknown[]) => void>;
  readonly bulkWrite: Mock<(...args: unknown[]) => void>;
  readonly findOne: Mock<(...args: unknown[]) => void>;
  readonly find: Mock<(...args: unknown[]) => void>;
  readonly aggregate: Mock<(...args: unknown[]) => void>;
  readonly countDocuments: Mock<(...args: unknown[]) => void>;
  readonly findOneAndDelete: Mock<(...args: unknown[]) => void>;
  readonly updateOne: Mock<(...args: unknown[]) => void>;
  readonly updateMany: Mock<(...args: unknown[]) => void>;
  readonly replaceOne: Mock<(...args: unknown[]) => void>;
  readonly findOneAndUpdate: Mock<(...args: unknown[]) => void>;
  readonly findOneAndReplace: Mock<(...args: unknown[]) => void>;
  readonly distinct: Mock<(...args: unknown[]) => void>;
  readonly estimatedDocumentCount: Mock<(...args: unknown[]) => void>;
  readonly indexes: Mock<(...args: unknown[]) => void>;
  readonly indexExists: Mock<(...args: unknown[]) => void>;
}

export interface MockMongoClientHarness {
  readonly client: MongoClient;
  readonly db: Db;
  readonly events: string[];
  readonly connectSpy: MockInstance<MongoClient['connect']>;
  readonly closeSpy: MockInstance<MongoClient['close']>;
  readonly dbSpy: MockInstance<MongoClient['db']>;
  readonly startSessionSpy: MockInstance<MongoClient['startSession']>;
  readonly commandSpy: MockInstance<Db['command']>;
  readonly collectionSpy: MockInstance<Db['collection']>;
  readonly sessions: SpiedSessionRecord[];
  readonly collections: Map<string, SpiedCollectionRecord>;
  createSession(options?: ClientSessionOptions): SpiedSessionRecord;
}

const DEFAULT_TEST_DB_NAME = 'vtuber_database_activity_store';

function createCollectionRecord(
  name: string,
  options: CollectionOptions | undefined,
): SpiedCollectionRecord {
  return {
    name,
    options,
    rawInstances: [],
    thisRefs: new Map<string, unknown>(),
    insertOne: vi.fn(),
    insertMany: vi.fn(),
    deleteOne: vi.fn(),
    deleteMany: vi.fn(),
    bulkWrite: vi.fn(),
    findOne: vi.fn(),
    find: vi.fn(),
    aggregate: vi.fn(),
    countDocuments: vi.fn(),
    findOneAndDelete: vi.fn(),
    updateOne: vi.fn(),
    updateMany: vi.fn(),
    replaceOne: vi.fn(),
    findOneAndUpdate: vi.fn(),
    findOneAndReplace: vi.fn(),
    distinct: vi.fn(),
    estimatedDocumentCount: vi.fn(),
    indexes: vi.fn(),
    indexExists: vi.fn(),
  };
}

function attachSpiesToCollection(
  rawCollection: Collection,
  record: SpiedCollectionRecord,
): void {
  const placeholderId = new ObjectId();

  const insertOneResult: InsertOneResult = {
    acknowledged: true,
    insertedId: placeholderId,
  };
  const insertManyResult: InsertManyResult = {
    acknowledged: true,
    insertedCount: 1,
    insertedIds: {0: placeholderId},
  };
  const deleteResult = {
    acknowledged: true,
    deletedCount: 1,
  };
  const updateResult: UpdateResult = {
    acknowledged: true,
    matchedCount: 1,
    modifiedCount: 1,
    upsertedCount: 0,
    upsertedId: null,
  };
  const defaultIndexes: IndexDescriptionInfo[] = [
    {v: 2, key: {_id: 1}, name: '_id_'},
  ];

  const origFind = rawCollection.find.bind(rawCollection);
  const origAggregate = rawCollection.aggregate.bind(rawCollection);

  vi.spyOn(rawCollection, 'insertOne').mockImplementation(function (
    this: Collection,
    doc: OptionalUnlessRequiredId<Document>,
    options?: InsertOneOptions,
  ): Promise<InsertOneResult> {
    record.thisRefs.set('insertOne', this);
    if (options !== undefined) {
      record.insertOne(doc, options);
    } else {
      record.insertOne(doc);
    }
    return Promise.resolve(insertOneResult);
  });

  vi.spyOn(rawCollection, 'insertMany').mockImplementation(function (
    this: Collection,
    docs,
    options,
  ) {
    record.thisRefs.set('insertMany', this);
    if (options !== undefined) {
      record.insertMany(docs, options);
    } else {
      record.insertMany(docs);
    }
    return Promise.resolve(insertManyResult);
  });

  vi.spyOn(rawCollection, 'deleteOne').mockImplementation(function (
    this: Collection,
    filter?: Filter<Document>,
    options?: DeleteOptions,
  ) {
    record.thisRefs.set('deleteOne', this);
    if (options !== undefined) {
      record.deleteOne(filter, options);
    } else if (filter !== undefined) {
      record.deleteOne(filter);
    } else {
      record.deleteOne();
    }
    return Promise.resolve(deleteResult);
  });

  vi.spyOn(rawCollection, 'deleteMany').mockImplementation(function (
    this: Collection,
    filter?: Filter<Document>,
    options?: DeleteOptions,
  ) {
    record.thisRefs.set('deleteMany', this);
    if (options !== undefined) {
      record.deleteMany(filter, options);
    } else if (filter !== undefined) {
      record.deleteMany(filter);
    } else {
      record.deleteMany();
    }
    return Promise.resolve(deleteResult);
  });

  vi.spyOn(rawCollection, 'bulkWrite').mockImplementation(function (
    this: Collection,
    operations,
    options,
  ) {
    record.thisRefs.set('bulkWrite', this);
    if (options !== undefined) {
      record.bulkWrite(operations, options);
    } else {
      record.bulkWrite(operations);
    }
    return Promise.reject(new Error('mock-bulk-write-intercepted'));
  });

  vi.spyOn(rawCollection, 'findOne').mockImplementation(function (
    this: Collection,
    filter?: Filter<Document>,
    options?: FindOptions,
  ) {
    record.thisRefs.set('findOne', this);
    if (options !== undefined) {
      record.findOne(filter, options);
    } else if (filter !== undefined) {
      record.findOne(filter);
    } else {
      record.findOne();
    }
    return Promise.resolve(null);
  });

  vi.spyOn(rawCollection, 'find').mockImplementation(function (
    this: Collection,
    filter?: Filter<Document>,
    options?: FindOptions,
  ) {
    record.thisRefs.set('find', this);
    if (options !== undefined) {
      record.find(filter, options);
    } else if (filter !== undefined) {
      record.find(filter);
    } else {
      record.find();
    }
    return filter !== undefined
      ? origFind(filter, options)
      : origFind({}, options);
  });

  vi.spyOn(rawCollection, 'aggregate').mockImplementation(function (
    this: Collection,
    pipeline,
    options,
  ) {
    record.thisRefs.set('aggregate', this);
    if (options !== undefined) {
      record.aggregate(pipeline, options);
    } else if (pipeline !== undefined) {
      record.aggregate(pipeline);
    } else {
      record.aggregate();
    }
    return origAggregate(pipeline, options);
  });

  vi.spyOn(rawCollection, 'countDocuments').mockImplementation(function (
    this: Collection,
    filter,
    options,
  ) {
    record.thisRefs.set('countDocuments', this);
    if (options !== undefined) {
      record.countDocuments(filter, options);
    } else if (filter !== undefined) {
      record.countDocuments(filter);
    } else {
      record.countDocuments();
    }
    return Promise.resolve(0);
  });

  vi.spyOn(rawCollection, 'findOneAndDelete').mockImplementation(function (
    this: Collection,
    filter: Filter<Document>,
    options?: FindOneAndDeleteOptions,
  ) {
    record.thisRefs.set('findOneAndDelete', this);
    if (options !== undefined) {
      record.findOneAndDelete(filter, options);
    } else {
      record.findOneAndDelete(filter);
    }
    return Promise.resolve(null);
  });

  vi.spyOn(rawCollection, 'updateOne').mockImplementation(function (
    this: Collection,
    filter: Filter<Document>,
    update: UpdateFilter<Document> | Document[],
    options?: UpdateOptions,
  ) {
    record.thisRefs.set('updateOne', this);
    if (options !== undefined) {
      record.updateOne(filter, update, options);
    } else {
      record.updateOne(filter, update);
    }
    return Promise.resolve(updateResult);
  });

  vi.spyOn(rawCollection, 'updateMany').mockImplementation(function (
    this: Collection,
    filter: Filter<Document>,
    update: UpdateFilter<Document> | Document[],
    options?: UpdateOptions,
  ) {
    record.thisRefs.set('updateMany', this);
    if (options !== undefined) {
      record.updateMany(filter, update, options);
    } else {
      record.updateMany(filter, update);
    }
    return Promise.resolve(updateResult);
  });

  vi.spyOn(rawCollection, 'replaceOne').mockImplementation(function (
    this: Collection,
    filter: Filter<Document>,
    replacement: WithoutId<Document>,
    options?: ReplaceOptions,
  ) {
    record.thisRefs.set('replaceOne', this);
    if (options !== undefined) {
      record.replaceOne(filter, replacement, options);
    } else {
      record.replaceOne(filter, replacement);
    }
    return Promise.resolve(updateResult);
  });

  vi.spyOn(rawCollection, 'findOneAndUpdate').mockImplementation(function (
    this: Collection,
    filter: Filter<Document>,
    update: UpdateFilter<Document> | Document[],
    options?: FindOneAndUpdateOptions,
  ) {
    record.thisRefs.set('findOneAndUpdate', this);
    if (options !== undefined) {
      record.findOneAndUpdate(filter, update, options);
    } else {
      record.findOneAndUpdate(filter, update);
    }
    return Promise.resolve(null);
  });

  vi.spyOn(rawCollection, 'findOneAndReplace').mockImplementation(function (
    this: Collection,
    filter: Filter<Document>,
    replacement: WithoutId<Document>,
    options?: FindOneAndReplaceOptions,
  ) {
    record.thisRefs.set('findOneAndReplace', this);
    if (options !== undefined) {
      record.findOneAndReplace(filter, replacement, options);
    } else {
      record.findOneAndReplace(filter, replacement);
    }
    return Promise.resolve(null);
  });

  vi.spyOn(rawCollection, 'distinct').mockImplementation(function (
    this: Collection,
    key: string,
    filter?: Filter<Document>,
    options?: Document,
  ) {
    record.thisRefs.set('distinct', this);
    if (options !== undefined) {
      record.distinct(key, filter, options);
    } else if (filter !== undefined) {
      record.distinct(key, filter);
    } else {
      record.distinct(key);
    }
    return Promise.resolve([]);
  });

  vi.spyOn(rawCollection, 'estimatedDocumentCount').mockImplementation(
    function (this: Collection, options) {
      record.thisRefs.set('estimatedDocumentCount', this);
      if (options !== undefined) {
        record.estimatedDocumentCount(options);
      } else {
        record.estimatedDocumentCount();
      }
      return Promise.resolve(42);
    },
  );

  vi.spyOn(rawCollection, 'indexes').mockImplementation(function (
    this: Collection,
    options,
  ) {
    record.thisRefs.set('indexes', this);
    if (options !== undefined) {
      record.indexes(options);
    } else {
      record.indexes();
    }
    return Promise.resolve(defaultIndexes);
  });

  vi.spyOn(rawCollection, 'indexExists').mockImplementation(function (
    this: Collection,
    indexes,
    options,
  ) {
    record.thisRefs.set('indexExists', this);
    if (options !== undefined) {
      record.indexExists(indexes, options);
    } else {
      record.indexExists(indexes);
    }
    return Promise.resolve(true);
  });
}

/**
 * Shared non-networked `MongoClient` / `Db` / `ClientSession` / `Collection` spy harness
 * constructed from genuine official `mongodb` driver instances with zero `as` casts.
 */
export function createMockMongoClientHarness(
  defaultDbName: string = DEFAULT_TEST_DB_NAME,
): MockMongoClientHarness {
  const client = new MongoClient(
    `mongodb://127.0.0.1:27017/${encodeURIComponent(defaultDbName)}`,
  );
  const events: string[] = [];

  const origDb = client.db.bind(client);
  const origStartSession = client.startSession.bind(client);

  const connectSpy = vi
    .spyOn(client, 'connect')
    .mockImplementation(async () => {
      events.push('connect');
      return Promise.resolve(client);
    });

  const closeSpy = vi.spyOn(client, 'close').mockImplementation(async () => {
    events.push('close');
    return Promise.resolve();
  });

  const collections = new Map<string, SpiedCollectionRecord>();
  const instrumentedDbs = new Map<string, Db>();

  const commandSpy = vi
    .fn<Db['command']>()
    .mockImplementation(async () => Promise.resolve({ok: 1}));

  function instrumentDb(targetDb: Db): {
    readonly db: Db;
    readonly collectionSpy: MockInstance<Db['collection']>;
  } {
    const origCollection = targetDb.collection.bind(targetDb);
    vi.spyOn(targetDb, 'command').mockImplementation((command, options) =>
      options !== undefined
        ? commandSpy(command, options)
        : commandSpy(command),
    );

    const collectionSpy = vi
      .spyOn(targetDb, 'collection')
      .mockImplementation(
        (name: string, options?: CollectionOptions): Collection => {
          let record = collections.get(name);
          if (record === undefined) {
            record = createCollectionRecord(name, options);
            collections.set(name, record);
          }
          const created =
            options !== undefined
              ? origCollection(name, options)
              : origCollection(name);
          record.rawInstances.push(created);
          attachSpiesToCollection(created, record);
          return created;
        },
      );

    return {db: targetDb, collectionSpy};
  }

  const primaryInstrumented = instrumentDb(origDb(defaultDbName));
  instrumentedDbs.set(defaultDbName, primaryInstrumented.db);

  const dbSpy = vi.spyOn(client, 'db').mockImplementation((dbName, options) => {
    const resolvedName = dbName ?? defaultDbName;
    const cached = instrumentedDbs.get(resolvedName);
    if (cached !== undefined) {
      return cached;
    }
    const created = instrumentDb(origDb(resolvedName, options)).db;
    instrumentedDbs.set(resolvedName, created);
    return created;
  });

  const sessions: SpiedSessionRecord[] = [];

  function createSession(options?: ClientSessionOptions): SpiedSessionRecord {
    const session =
      options !== undefined ? origStartSession(options) : origStartSession();
    const id = `session-${sessions.length + 1}`;
    let active = false;

    const startTransactionSpy = vi
      .spyOn(session, 'startTransaction')
      .mockImplementation((_txOptions?: TransactionOptions) => {
        active = true;
        events.push('startTransaction');
      });
    const commitTransactionSpy = vi
      .spyOn(session, 'commitTransaction')
      .mockImplementation(async () => {
        active = false;
        events.push('commitTransaction');
        return Promise.resolve();
      });
    const abortTransactionSpy = vi
      .spyOn(session, 'abortTransaction')
      .mockImplementation(async () => {
        active = false;
        events.push('abortTransaction');
        return Promise.resolve();
      });
    const endSessionSpy = vi
      .spyOn(session, 'endSession')
      .mockImplementation(async () => {
        events.push('endSession');
        return Promise.resolve();
      });
    const inTransactionSpy = vi
      .spyOn(session, 'inTransaction')
      .mockImplementation(() => active);
    const withTransactionSpy = vi
      .spyOn(session, 'withTransaction')
      .mockImplementation(async fn => {
        events.push('withTransaction');
        return fn(session);
      });

    const record: SpiedSessionRecord = {
      id,
      options,
      session,
      startTransactionSpy,
      commitTransactionSpy,
      abortTransactionSpy,
      endSessionSpy,
      inTransactionSpy,
      withTransactionSpy,
      setActive: (next: boolean) => {
        active = next;
      },
    };
    sessions.push(record);
    return record;
  }

  const startSessionSpy = vi
    .spyOn(client, 'startSession')
    .mockImplementation((options?: ClientSessionOptions) => {
      events.push('startSession');
      return createSession(options).session;
    });

  return {
    client,
    db: primaryInstrumented.db,
    events,
    connectSpy,
    closeSpy,
    dbSpy,
    startSessionSpy,
    commandSpy,
    collectionSpy: primaryInstrumented.collectionSpy,
    sessions,
    collections,
    createSession,
  };
}
