import type {ModuleMetadata, Provider} from '@nestjs/common';
import type {ModuleAsyncOptions} from '@stardustsorcery/nestjs-lib-common';
import type {CollectionOptions, MongoClient, MongoClientOptions} from 'mongodb';
import type {ResolveMongodbEnvOptions} from '../env/index.js';

/**
 * Custom `MongoClient` constructor/factory hook (useful for unit tests or custom driver wrapping).
 */
export type MongodbClientFactory = (
  uri: string,
  options: MongoClientOptions,
) => MongoClient;

/**
 * Runtime MongoDB connection behavior options returned by async factories or passed to `MongodbModule.forRoot`.
 */
export interface MongodbOptions {
  /**
   * MongoDB connection URI (`mongodb://...` or `mongodb+srv://...`).
   */
  readonly uri: string;
  /**
   * Target database name resolved for `Db` and `MongodbConnection`.
   * When omitted, extracted from the database path segment of `uri`.
   */
  readonly databaseName?: string;
  /**
   * Driver options passed to `new MongoClient(uri, clientOptions)`.
   */
  readonly clientOptions?: MongoClientOptions;
  /**
   * Whether to invoke `client.connect()` during NestJS `onModuleInit`.
   *
   * @default true
   */
  readonly connectOnInit?: boolean;
  /**
   * Whether to verify connectivity with `{ ping: 1 }` during NestJS `onModuleInit`.
   *
   * @default false
   */
  readonly pingOnInit?: boolean;
  /**
   * Optional timeout in milliseconds applied when `pingOnInit` is `true`.
   */
  readonly pingTimeoutMs?: number;
  /**
   * Whether `MongodbTransactionManager` should use MongoDB's retrying `session.withTransaction(...)`
   * loop instead of 1-shot `startTransaction` / `commitTransaction` / `abortTransaction`.
   *
   * @default false
   */
  readonly retryTransientErrors?: boolean;
  /**
   * Optional custom `MongoClient` factory overriding `new MongoClient(uri, clientOptions)`.
   */
  readonly clientFactory?: MongodbClientFactory;
}

/**
 * NestJS DI registration metadata shared by `MongodbModule.forRoot`, `MongodbModule.forRootAsync`,
 * and `MongodbModule.forRootFromConfig`.
 */
export interface MongodbModuleExtras {
  /**
   * Logical connection name distinguishing multiple MongoDB clusters/databases in a single NestJS app.
   *
   * @default 'default'
   */
  readonly connectionName?: string;
  /**
   * Whether to register `MongoClient`, `Db`, and `MongodbConnection` tokens in the global NestJS DI scope.
   *
   * @default false
   */
  readonly isGlobal?: boolean;
  /**
   * Whether to register this connection's `MongodbTransactionManager` as the `'default'`
   * transaction manager in `TransactionManagerRegistry` (automatically `true` when `connectionName === 'default'`).
   *
   * @default connectionName === 'default'
   */
  readonly isDefaultTransactionManager?: boolean;
  /**
   * Additional helper providers registered within this dynamic module scope.
   */
  readonly extraProviders?: Provider[];
}

/**
 * Synchronous registration options for `MongodbModule.forRoot`.
 */
export type MongodbModuleOptions = MongodbOptions & MongodbModuleExtras;

/**
 * Factory class contract for `useClass` / `useExisting` in `MongodbModule.forRootAsync`.
 */
export interface MongodbOptionsFactory {
  createMongodbOptions(): MongodbOptions | Promise<MongodbOptions>;
}

/**
 * Type-safe asynchronous registration options for `MongodbModule.forRootAsync`.
 * Exactly one of `useFactory`, `useClass`, or `useExisting` must be specified.
 */
export type MongodbModuleAsyncOptions = ModuleAsyncOptions<
  MongodbOptions,
  'createMongodbOptions',
  MongodbModuleExtras
>;

/**
 * Registration options for `MongodbModule.forRootFromConfig`, resolving MongoDB connection parameters
 * via DI-injected `ConfigService` (`@stardustsorcery/nestjs-lib-common`) and `resolveMongodbConfig`.
 */
export interface MongodbFromConfigOptions
  extends
    ResolveMongodbEnvOptions,
    MongodbModuleExtras,
    Pick<ModuleMetadata, 'imports'>,
    Pick<
      MongodbOptions,
      | 'connectOnInit'
      | 'pingOnInit'
      | 'pingTimeoutMs'
      | 'retryTransientErrors'
      | 'clientFactory'
    > {}

/**
 * Explicit collection descriptor with optional driver `CollectionOptions` for `MongodbModule.forFeature`.
 */
export interface MongodbCollectionDefinition {
  readonly name: string;
  readonly options?: CollectionOptions;
}

/**
 * Collection registration entry accepted by `MongodbModule.forFeature`.
 */
export type MongodbCollectionInput = string | MongodbCollectionDefinition;
