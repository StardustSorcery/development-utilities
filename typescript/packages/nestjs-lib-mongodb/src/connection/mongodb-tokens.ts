import {Inject} from '@nestjs/common';
import {
  MongodbCollectionNameSchema,
  MongodbConnectionNameSchema,
} from '../internal/schemas.js';

/**
 * Default logical MongoDB connection name used when `connectionName` is omitted.
 */
export const DEFAULT_MONGODB_CONNECTION_NAME = 'default';

/**
 * Validates and normalizes an optional MongoDB `connectionName` (defaults to `'default'`).
 */
export function normalizeMongodbConnectionName(
  connectionName?: string,
): string {
  if (connectionName === undefined) {
    return DEFAULT_MONGODB_CONNECTION_NAME;
  }
  const result = MongodbConnectionNameSchema.safeParse(connectionName);
  if (!result.success) {
    throw new RangeError('MongoDB connectionName must be a non-empty string.', {
      cause: result.error,
    });
  }
  return result.data;
}

/**
 * Validates and normalizes a MongoDB collection name.
 */
export function normalizeMongodbCollectionName(collectionName: string): string {
  const result = MongodbCollectionNameSchema.safeParse(collectionName);
  if (!result.success) {
    throw new RangeError(
      `Invalid MongoDB collectionName "${collectionName}": ${result.error.issues[0]?.message ?? 'must be a valid collection name.'}`,
      {cause: result.error},
    );
  }
  return result.data;
}

/**
 * Creates a deterministic, cross-realm NestJS DI symbol token for a `MongoClient`
 * registered under `connectionName` (defaults to `'default'`).
 */
export function createMongodbClientToken(connectionName?: string): symbol {
  const normalized = normalizeMongodbConnectionName(connectionName);
  return Symbol.for(`@stardustsorcery/nestjs-lib-mongodb/client:${normalized}`);
}

/**
 * Creates a deterministic, cross-realm NestJS DI symbol token for a MongoDB `Db`
 * registered under `connectionName` (defaults to `'default'`).
 */
export function createMongodbDbToken(connectionName?: string): symbol {
  const normalized = normalizeMongodbConnectionName(connectionName);
  return Symbol.for(`@stardustsorcery/nestjs-lib-mongodb/db:${normalized}`);
}

/**
 * Creates a deterministic, cross-realm NestJS DI symbol token for a `MongodbConnection`
 * registered under `connectionName` (defaults to `'default'`).
 */
export function createMongodbConnectionToken(connectionName?: string): symbol {
  const normalized = normalizeMongodbConnectionName(connectionName);
  return Symbol.for(
    `@stardustsorcery/nestjs-lib-mongodb/connection:${normalized}`,
  );
}

/**
 * Creates a deterministic, cross-realm NestJS DI symbol token for a MongoDB `Collection`
 * registered via `MongodbModule.forFeature` under `collectionName` and `connectionName` (defaults to `'default'`).
 */
export function createMongodbCollectionToken(
  collectionName: string,
  connectionName?: string,
): symbol {
  const normalizedConnection = normalizeMongodbConnectionName(connectionName);
  const normalizedCollection = normalizeMongodbCollectionName(collectionName);
  return Symbol.for(
    `@stardustsorcery/nestjs-lib-mongodb/collection:${normalizedConnection}/${normalizedCollection}`,
  );
}

/**
 * Default NestJS DI injection token for the `'default'` `MongoClient`.
 */
export const MONGODB_CLIENT_TOKEN: symbol = createMongodbClientToken();

/**
 * Default NestJS DI injection token for the `'default'` MongoDB `Db`.
 */
export const MONGODB_DB_TOKEN: symbol = createMongodbDbToken();

/**
 * Default NestJS DI injection token for the `'default'` `MongodbConnection`.
 */
export const MONGODB_CONNECTION_TOKEN: symbol = createMongodbConnectionToken();

/**
 * Parameter / property decorator injecting the `MongoClient` for `connectionName` (defaults to `'default'`).
 */
export function InjectMongodbClient(
  connectionName?: string,
): ParameterDecorator & PropertyDecorator {
  return Inject(createMongodbClientToken(connectionName));
}

/**
 * Parameter / property decorator injecting the MongoDB `Db` for `connectionName` (defaults to `'default'`).
 */
export function InjectMongodbDb(
  connectionName?: string,
): ParameterDecorator & PropertyDecorator {
  return Inject(createMongodbDbToken(connectionName));
}

/**
 * Parameter / property decorator injecting the `MongodbConnection` for `connectionName` (defaults to `'default'`).
 */
export function InjectMongodbConnection(
  connectionName?: string,
): ParameterDecorator & PropertyDecorator {
  return Inject(createMongodbConnectionToken(connectionName));
}

/**
 * Parameter / property decorator injecting a session-aware MongoDB `Collection` registered via `MongodbModule.forFeature`.
 */
export function InjectMongodbCollection(
  collectionName: string,
  connectionName?: string,
): ParameterDecorator & PropertyDecorator {
  return Inject(createMongodbCollectionToken(collectionName, connectionName));
}
