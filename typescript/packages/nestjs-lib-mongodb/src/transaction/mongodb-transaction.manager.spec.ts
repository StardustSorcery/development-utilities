import {TransactionError} from '@stardustsorcery/nestjs-lib-common';
import {WriteConcern} from 'mongodb';
import {describe, expect, it} from 'vitest';
import {createMockMongoClientHarness} from '../__tests__/mongodb-harness.test.js';
import {MongodbConnection} from '../connection/index.js';
import {
  MongodbTransactionManager,
  mapMongodbTransactionOptions,
} from './index.js';

function createTransactionHarness(connectionName?: string) {
  const harness = createMockMongoClientHarness();
  const connection = new MongodbConnection(
    harness.client,
    harness.db,
    connectionName,
  );
  return {harness, connection};
}

describe('mapMongodbTransactionOptions', () => {
  it('maps TransactionExecutionOptions and strict Zod-validated driverOptions cleanly to MongoDB TransactionOptions & ClientSessionOptions', () => {
    expect(mapMongodbTransactionOptions()).toEqual({
      transactionOptions: undefined,
      sessionOptions: undefined,
      retryTransientErrors: false,
    });

    expect(
      mapMongodbTransactionOptions({
        timeoutMs: 3000,
      }).transactionOptions,
    ).toEqual({
      maxCommitTimeMS: 3000,
    });

    const majorityWriteConcern = new WriteConcern('majority');
    const driverOverrides = mapMongodbTransactionOptions(
      {
        timeoutMs: 2000,
        driverOptions: {
          retryTransientErrors: true,
          sessionOptions: {causalConsistency: true},
          transactionOptions: {
            readConcern: {level: 'snapshot'},
            writeConcern: majorityWriteConcern,
            maxCommitTimeMS: 5000,
          },
        },
      },
      {
        defaultTransactionOptions: {readPreference: 'primary'},
        defaultSessionOptions: {snapshot: false},
      },
    );

    expect(driverOverrides.retryTransientErrors).toBe(true);
    expect(driverOverrides.sessionOptions).toEqual({
      snapshot: false,
      causalConsistency: true,
    });
    expect(driverOverrides.transactionOptions).toEqual({
      readPreference: 'primary',
      readConcern: {level: 'snapshot'},
      writeConcern: majorityWriteConcern,
      maxCommitTimeMS: 5000,
    });
  });

  it('rejects invalid timeoutMs with RangeError and rejects wrong driverOptions types or unknown keys via strict Zod schema with TransactionError', () => {
    expect(() =>
      mapMongodbTransactionOptions({
        timeoutMs: 0,
      }),
    ).toThrow(RangeError);

    expect(() =>
      mapMongodbTransactionOptions({
        timeoutMs: -10,
      }),
    ).toThrow(RangeError);

    expect(() =>
      mapMongodbTransactionOptions({
        timeoutMs: Number.NaN,
      }),
    ).toThrow(RangeError);

    expect(() =>
      mapMongodbTransactionOptions({
        timeoutMs: Number.POSITIVE_INFINITY,
      }),
    ).toThrow(RangeError);

    // Wrong runtime type for retryTransientErrors (string 'true' instead of boolean)
    expect(() =>
      mapMongodbTransactionOptions({
        driverOptions: {
          retryTransientErrors: 'true',
        },
      }),
    ).toThrow(TransactionError);

    // Unknown / removed duplicate top-level keys must be rejected by z.strictObject
    expect(() =>
      mapMongodbTransactionOptions({
        driverOptions: {
          maxCommitTimeMS: 5000,
        },
      }),
    ).toThrow(TransactionError);

    expect(() =>
      mapMongodbTransactionOptions({
        driverOptions: {
          readConcern: {level: 'majority'},
        },
      }),
    ).toThrow(TransactionError);

    expect(() =>
      mapMongodbTransactionOptions({
        driverOptions: {
          typoKey: 123,
        },
      }),
    ).toThrow(TransactionError);

    // Non-plain-object or invalid nested maxCommitTimeMS inside transactionOptions
    expect(() =>
      mapMongodbTransactionOptions({
        driverOptions: {
          transactionOptions: 'not-an-object',
        },
      }),
    ).toThrow(TransactionError);

    expect(() =>
      mapMongodbTransactionOptions({
        driverOptions: {
          transactionOptions: {
            maxCommitTimeMS: -5,
          },
        },
      }),
    ).toThrow(TransactionError);

    expect(() =>
      mapMongodbTransactionOptions({
        driverOptions: {
          sessionOptions: ['not-an-object'],
        },
      }),
    ).toThrow(TransactionError);
  });
});

describe('MongodbTransactionManager', () => {
  it('executes 1-shot startTransaction / commitTransaction / endSession by default without using retrying withTransaction', async () => {
    const {harness, connection} = createTransactionHarness('activity-store');
    const manager = new MongodbTransactionManager(connection);

    expect(manager.name).toBe('activity-store');

    let invocations = 0;
    const result = await manager.executeInNewTransaction(
      async session => {
        invocations += 1;
        harness.events.push('callback');
        expect(session).toBe(harness.sessions[0]?.session);
        return Promise.resolve('committed-ok');
      },
      {
        timeoutMs: 2500,
        driverOptions: {
          transactionOptions: {
            readConcern: {level: 'snapshot'},
          },
        },
      },
    );

    expect(result).toBe('committed-ok');
    expect(invocations).toBe(1);
    const sessionRecord = harness.sessions[0];
    if (sessionRecord === undefined) {
      throw new Error('Expected sessionRecord to be recorded');
    }
    expect(sessionRecord.withTransactionSpy).not.toHaveBeenCalled();
    expect(sessionRecord.startTransactionSpy).toHaveBeenCalledWith({
      readConcern: {level: 'snapshot'},
      maxCommitTimeMS: 2500,
    });
    expect(harness.events).toEqual([
      'connect',
      'startSession',
      'startTransaction',
      'callback',
      'commitTransaction',
      'endSession',
    ]);
  });

  it('aborts 1-shot transaction without retrying fn when callback throws and always ends session', async () => {
    const {harness, connection} = createTransactionHarness();
    const manager = new MongodbTransactionManager(connection);

    expect(manager.name).toBe('default');

    let invocations = 0;
    await expect(
      manager.executeInNewTransaction(async () => {
        invocations += 1;
        harness.events.push('callback-throw');
        await Promise.resolve();
        throw new Error('usecase validation failure');
      }),
    ).rejects.toThrow('usecase validation failure');

    expect(invocations).toBe(1);
    const sessionRecord = harness.sessions[0];
    if (sessionRecord === undefined) {
      throw new Error('Expected sessionRecord to be recorded');
    }
    expect(sessionRecord.commitTransactionSpy).not.toHaveBeenCalled();
    expect(sessionRecord.abortTransactionSpy).toHaveBeenCalledTimes(1);
    expect(sessionRecord.endSessionSpy).toHaveBeenCalledTimes(1);
    expect(harness.events).toEqual([
      'connect',
      'startSession',
      'startTransaction',
      'callback-throw',
      'abortTransaction',
      'endSession',
    ]);
  });

  it('skips abortTransaction when session.inTransaction() is already false on error', async () => {
    const {harness, connection} = createTransactionHarness();
    const manager = new MongodbTransactionManager(connection);

    await expect(
      manager.executeInNewTransaction(async () => {
        harness.sessions[0]?.setActive(false);
        await Promise.resolve();
        throw new Error('already aborted by server');
      }),
    ).rejects.toThrow('already aborted by server');

    const sessionRecord = harness.sessions[0];
    if (sessionRecord === undefined) {
      throw new Error('Expected sessionRecord to be recorded');
    }
    expect(sessionRecord.abortTransactionSpy).not.toHaveBeenCalled();
    expect(sessionRecord.endSessionSpy).toHaveBeenCalledTimes(1);
  });

  it('supports opt-in retryTransientErrors via manager options or driverOptions using session.withTransaction', async () => {
    const {harness, connection} = createTransactionHarness('activity-store');
    const manager = new MongodbTransactionManager(connection);

    const res = await manager.executeInNewTransaction(
      async session => {
        expect(session).toBe(harness.sessions[0]?.session);
        return Promise.resolve(42);
      },
      {
        driverOptions: {
          retryTransientErrors: true,
          sessionOptions: {causalConsistency: false},
          transactionOptions: {readConcern: {level: 'majority'}},
        },
      },
    );

    expect(res).toBe(42);
    expect(harness.startSessionSpy).toHaveBeenCalledWith({
      causalConsistency: false,
    });
    const sessionRecord = harness.sessions[0];
    if (sessionRecord === undefined) {
      throw new Error('Expected sessionRecord to be recorded');
    }
    const lastWithTxCall = sessionRecord.withTransactionSpy.mock.lastCall;
    expect(typeof lastWithTxCall?.[0]).toBe('function');
    expect(lastWithTxCall?.[1]).toEqual({
      readConcern: {level: 'majority'},
    });
    expect(sessionRecord.startTransactionSpy).not.toHaveBeenCalled();
    expect(sessionRecord.endSessionSpy).toHaveBeenCalledTimes(1);
  });
});
