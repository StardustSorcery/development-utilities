import {z} from 'zod';
import type {MongodbPingOptions} from '../connection/index.js';
import {validateOptionalPositiveTimeoutMs} from '../internal/schemas.js';

/**
 * Default health check indicator key used by {@link createMongodbReadinessIndicator}.
 */
export const DEFAULT_MONGODB_HEALTH_KEY = 'mongodb';

/**
 * Default `{ ping: 1 }` readiness check timeout in milliseconds.
 */
export const DEFAULT_MONGODB_READINESS_TIMEOUT_MS = 1500;

/**
 * Binary health status reported by {@link createMongodbReadinessIndicator}.
 */
export type MongodbHealthIndicatorStatus = 'up' | 'down';

/**
 * Metadata payload attached when a MongoDB readiness check reports `'up'`.
 */
export type MongodbHealthIndicatorUpData = {
  readonly database?: string;
};

/**
 * Metadata payload attached when a MongoDB readiness check reports `'down'`.
 * Intentionally omits raw error strings so public `/readyz` 503 responses never leak sensitive URI/auth details.
 */
export type MongodbHealthIndicatorDownData = {
  readonly database?: string;
  readonly reason: string;
};

/**
 * Structural equivalent of `@nestjs/terminus` `HealthIndicatorResult` matching `@stardustsorcery/nestjs-lib-appcore`.
 */
export type HealthIndicatorResultLike<
  TKey extends string = string,
  TStatus extends MongodbHealthIndicatorStatus = MongodbHealthIndicatorStatus,
> = Record<TKey, {status: TStatus} & Record<string, unknown>>;

/**
 * Structural equivalent of `@nestjs/terminus` `HealthIndicatorSession` without a hard runtime dependency on `@nestjs/terminus`.
 */
export interface HealthIndicatorSessionLike<TKey extends string = string> {
  up(
    data?: MongodbHealthIndicatorUpData,
  ): HealthIndicatorResultLike<TKey, 'up'>;
  down(
    data?: MongodbHealthIndicatorDownData,
  ): HealthIndicatorResultLike<TKey, 'down'>;
}

/**
 * Structural equivalent of `@nestjs/terminus` `HealthIndicatorService` accepted by {@link createMongodbReadinessIndicator}.
 */
export interface HealthIndicatorServiceLike {
  check<const TKey extends string>(key: TKey): HealthIndicatorSessionLike<TKey>;
}

/**
 * Minimal structural contract satisfied by `MongodbConnection` for readiness probing.
 */
export interface MongodbPingableConnection {
  readonly databaseName?: string;
  ping(options?: MongodbPingOptions): Promise<void>;
}

/**
 * Configuration options for {@link createMongodbReadinessIndicator}.
 */
export interface MongodbReadinessIndicatorOptions<
  TKey extends string = typeof DEFAULT_MONGODB_HEALTH_KEY,
> {
  /**
   * Key under which the MongoDB health status is reported in `/readyz` responses.
   * Must be a non-empty string without leading or trailing whitespace.
   *
   * @default 'mongodb'
   */
  readonly key?: TKey;
  /**
   * Timeout in milliseconds forwarded to `connection.ping({ timeoutMs })`.
   *
   * @default 1500
   */
  readonly timeoutMs?: number;
}

/**
 * Async health indicator thunk compatible with `HealthModule` `readinessIndicators` in `@stardustsorcery/nestjs-lib-appcore`.
 */
export type MongodbReadinessIndicatorFunction<TKey extends string = string> =
  () => Promise<HealthIndicatorResultLike<TKey>>;

const MongodbHealthIndicatorKeySchema = z
  .string()
  .min(1, {
    message:
      'createMongodbReadinessIndicator options.key must be a non-empty string.',
  })
  .refine(s => s.trim() === s, {
    message:
      'createMongodbReadinessIndicator options.key must not contain leading or trailing whitespace.',
  });

function buildReadinessIndicatorThunk<const TKey extends string>(
  connection: MongodbPingableConnection,
  indicatorService: HealthIndicatorServiceLike,
  key: TKey,
  timeoutMs: number,
): MongodbReadinessIndicatorFunction<TKey> {
  return async (): Promise<HealthIndicatorResultLike<TKey>> => {
    const session = indicatorService.check(key);
    const databaseName = connection.databaseName;
    try {
      await connection.ping({timeoutMs});
      return databaseName !== undefined
        ? session.up({database: databaseName})
        : session.up();
    } catch {
      return session.down({
        ...(databaseName !== undefined ? {database: databaseName} : {}),
        reason: 'ping_failed',
      });
    }
  };
}

/**
 * Creates a Kubernetes Readiness health indicator thunk executing `connection.ping({ timeoutMs })`
 * and returning `session.up(...)` / `session.down(...)` via a structural `HealthIndicatorService`
 * (causing `HealthModule` `/readyz` in `@stardustsorcery/nestjs-lib-appcore` to return HTTP 200 when healthy and HTTP 503 when down).
 */
export function createMongodbReadinessIndicator(
  connection: MongodbPingableConnection,
  indicatorService: HealthIndicatorServiceLike,
  options?: {
    readonly key?: undefined;
    readonly timeoutMs?: number;
  },
): MongodbReadinessIndicatorFunction<typeof DEFAULT_MONGODB_HEALTH_KEY>;
export function createMongodbReadinessIndicator<const TKey extends string>(
  connection: MongodbPingableConnection,
  indicatorService: HealthIndicatorServiceLike,
  options: {
    readonly key: TKey;
    readonly timeoutMs?: number;
  },
): MongodbReadinessIndicatorFunction<TKey>;
export function createMongodbReadinessIndicator<const TKey extends string>(
  connection: MongodbPingableConnection,
  indicatorService: HealthIndicatorServiceLike,
  options?: MongodbReadinessIndicatorOptions<TKey>,
): () => Promise<
  | HealthIndicatorResultLike<TKey>
  | HealthIndicatorResultLike<typeof DEFAULT_MONGODB_HEALTH_KEY>
>;
export function createMongodbReadinessIndicator<const TKey extends string>(
  connection: MongodbPingableConnection,
  indicatorService: HealthIndicatorServiceLike,
  options?: MongodbReadinessIndicatorOptions<TKey>,
):
  | MongodbReadinessIndicatorFunction<TKey>
  | MongodbReadinessIndicatorFunction<typeof DEFAULT_MONGODB_HEALTH_KEY> {
  const timeoutMs =
    validateOptionalPositiveTimeoutMs(
      options?.timeoutMs,
      'createMongodbReadinessIndicator options.timeoutMs',
    ) ?? DEFAULT_MONGODB_READINESS_TIMEOUT_MS;

  if (options?.key !== undefined) {
    const keyResult = MongodbHealthIndicatorKeySchema.safeParse(options.key);
    if (!keyResult.success) {
      throw new RangeError(
        keyResult.error.issues[0]?.message ??
          'createMongodbReadinessIndicator options.key is invalid.',
        {cause: keyResult.error},
      );
    }
    return buildReadinessIndicatorThunk(
      connection,
      indicatorService,
      options.key,
      timeoutMs,
    );
  }

  return buildReadinessIndicatorThunk(
    connection,
    indicatorService,
    DEFAULT_MONGODB_HEALTH_KEY,
    timeoutMs,
  );
}
