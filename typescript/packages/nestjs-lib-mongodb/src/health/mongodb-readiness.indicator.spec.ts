import {randomUUID} from 'node:crypto';
import {describe, expect, it, vi} from 'vitest';
import {z} from 'zod';
import {
  DEFAULT_MONGODB_HEALTH_KEY,
  DEFAULT_MONGODB_READINESS_TIMEOUT_MS,
  createMongodbReadinessIndicator,
  type HealthIndicatorResultLike,
  type HealthIndicatorServiceLike,
  type HealthIndicatorSessionLike,
  type MongodbHealthIndicatorDownData,
  type MongodbHealthIndicatorUpData,
  type MongodbPingableConnection,
} from './index.js';

const UpEntrySchema = z.looseObject({
  status: z.literal('up'),
  database: z.string().optional(),
});

const DownEntrySchema = z.looseObject({
  status: z.literal('down'),
  database: z.string().optional(),
  reason: z.string(),
});

class FakeTerminusSession<
  const TKey extends string,
> implements HealthIndicatorSessionLike<TKey> {
  constructor(private readonly key: TKey) {}

  up(
    data?: MongodbHealthIndicatorUpData,
  ): HealthIndicatorResultLike<TKey, 'up'> {
    return z.record(z.literal(this.key), UpEntrySchema).parse({
      [this.key]: {
        status: 'up',
        ...(data ?? {}),
      },
    });
  }

  down(
    data?: MongodbHealthIndicatorDownData,
  ): HealthIndicatorResultLike<TKey, 'down'> {
    return z.record(z.literal(this.key), DownEntrySchema).parse({
      [this.key]: {
        status: 'down',
        reason: data?.reason ?? 'unknown',
        ...(data?.database !== undefined ? {database: data.database} : {}),
      },
    });
  }
}

class FakeTerminusHealthIndicatorService implements HealthIndicatorServiceLike {
  check<const TKey extends string>(key: TKey): FakeTerminusSession<TKey> {
    return new FakeTerminusSession(key);
  }
}

describe('createMongodbReadinessIndicator', () => {
  it('returns "up" under literal default key "mongodb" without casts and satisfies HealthIndicatorServiceLike', async () => {
    expect(DEFAULT_MONGODB_HEALTH_KEY).toBe('mongodb');
    expect(DEFAULT_MONGODB_READINESS_TIMEOUT_MS).toBe(1500);

    const pingSpy = vi
      .fn<(options?: {readonly timeoutMs?: number}) => Promise<void>>()
      .mockResolvedValue(undefined);
    const connection: MongodbPingableConnection = {
      databaseName: 'vtuber_database_activity_store',
      ping: pingSpy,
    };

    const terminusService = new FakeTerminusHealthIndicatorService();
    const serviceLike: HealthIndicatorServiceLike = terminusService;
    expect(serviceLike).toBe(terminusService);

    const indicator = createMongodbReadinessIndicator(
      connection,
      terminusService,
    );

    const result = await indicator();
    // Compile-time literal key verification without `as`: result.mongodb is typed!
    expect(result.mongodb.status).toBe('up');
    expect(pingSpy).toHaveBeenCalledWith({
      timeoutMs: DEFAULT_MONGODB_READINESS_TIMEOUT_MS,
    });
    expect(result).toEqual({
      mongodb: {
        status: 'up',
        database: 'vtuber_database_activity_store',
      },
    });
  });

  it('returns "down" with custom literal key & timeoutMs when ping fails, without leaking raw error secrets', async () => {
    const sensitiveDiagnostic = randomUUID();
    const pingSpy = vi
      .fn<(options?: {readonly timeoutMs?: number}) => Promise<void>>()
      .mockRejectedValue(
        new Error(
          `MongoServerSelectionError: mongo.example.com:27017 timed out (${sensitiveDiagnostic})`,
        ),
      );
    const connection: MongodbPingableConnection = {
      databaseName: 'vtuber_database_activity_store',
      ping: pingSpy,
    };

    const indicator = createMongodbReadinessIndicator(
      connection,
      new FakeTerminusHealthIndicatorService(),
      {
        key: 'activity_store_mongodb',
        timeoutMs: 750,
      },
    );

    const result = await indicator();
    expect(result.activity_store_mongodb.status).toBe('down');
    expect(pingSpy).toHaveBeenCalledWith({timeoutMs: 750});
    expect(result).toEqual({
      activity_store_mongodb: {
        status: 'down',
        database: 'vtuber_database_activity_store',
        reason: 'ping_failed',
      },
    });
    expect(JSON.stringify(result)).not.toContain(sensitiveDiagnostic);
  });

  it('rejects empty or whitespace-padded indicator keys (preventing TKey literal vs runtime mismatch) and invalid timeoutMs', () => {
    const connection: MongodbPingableConnection = {
      ping: () => Promise.resolve(),
    };
    const indicatorService = new FakeTerminusHealthIndicatorService();

    expect(() =>
      createMongodbReadinessIndicator(connection, indicatorService, {
        key: '',
      }),
    ).toThrow(RangeError);

    expect(() =>
      createMongodbReadinessIndicator(connection, indicatorService, {
        key: '   ',
      }),
    ).toThrow(RangeError);

    // Must throw rather than silently trimming '  mongodb  ' while typing return as Record<'  mongodb  ', ...>
    expect(() =>
      createMongodbReadinessIndicator(connection, indicatorService, {
        key: '  mongodb  ',
      }),
    ).toThrow(RangeError);

    expect(() =>
      createMongodbReadinessIndicator(connection, indicatorService, {
        key: ' leading',
      }),
    ).toThrow(RangeError);

    expect(() =>
      createMongodbReadinessIndicator(connection, indicatorService, {
        key: 'trailing ',
      }),
    ).toThrow(RangeError);

    expect(() =>
      createMongodbReadinessIndicator(connection, indicatorService, {
        timeoutMs: 0,
      }),
    ).toThrow(RangeError);

    expect(() =>
      createMongodbReadinessIndicator(connection, indicatorService, {
        timeoutMs: -100,
      }),
    ).toThrow(RangeError);

    expect(() =>
      createMongodbReadinessIndicator(connection, indicatorService, {
        timeoutMs: Number.NaN,
      }),
    ).toThrow(RangeError);

    expect(() =>
      createMongodbReadinessIndicator(connection, indicatorService, {
        timeoutMs: Number.POSITIVE_INFINITY,
      }),
    ).toThrow(RangeError);
  });
});
