import {
  Module,
  type DynamicModule,
  type OnApplicationShutdown,
  type OnModuleDestroy,
  type OnModuleInit,
  type Provider,
} from '@nestjs/common';
import {
  ConfigService,
  TransactionManagerRegistry,
  createAsyncOptionsProviders,
  type ConfigReader,
} from '@stardustsorcery/nestjs-lib-common';
import {MongoClient, type Collection, type Db} from 'mongodb';
import {
  DEFAULT_MONGODB_CONNECTION_NAME,
  MongodbConnection,
  createMongodbClientToken,
  createMongodbCollectionToken,
  createMongodbConnectionToken,
  createMongodbDbToken,
  normalizeMongodbCollectionName,
  normalizeMongodbConnectionName,
} from '../connection/index.js';
import {MongodbConfigError, resolveMongodbConfig} from '../env/index.js';
import {resolveValidatedMongodbDatabaseName} from '../env/mongodb-env.js';
import {validateOptionalPositiveTimeoutMs} from '../internal/schemas.js';
import {MongodbTransactionManager} from '../transaction/index.js';
import type {
  MongodbCollectionInput,
  MongodbFromConfigOptions,
  MongodbModuleAsyncOptions,
  MongodbModuleOptions,
  MongodbOptions,
} from './mongodb-module.options.js';

function resolveModuleDatabaseName(options: MongodbOptions): string {
  return resolveValidatedMongodbDatabaseName({
    uri: options.uri,
    ...(options.databaseName !== undefined
      ? {databaseName: options.databaseName}
      : {}),
    missingMessage:
      'MongodbModule requires "databaseName" to be specified when "uri" does not contain a database path.',
  });
}

function instantiateMongodbConnection(
  connectionName: string,
  options: MongodbOptions,
): MongodbConnection {
  const databaseName = resolveModuleDatabaseName(options);
  const clientOptions = options.clientOptions ?? {};
  const trimmedUri = options.uri.trim();
  const client =
    options.clientFactory !== undefined
      ? options.clientFactory(trimmedUri, clientOptions)
      : new MongoClient(trimmedUri, clientOptions);
  const db = client.db(databaseName);
  return new MongodbConnection(client, db, connectionName);
}

class MongodbConnectionLifecycleManager
  implements OnModuleInit, OnModuleDestroy, OnApplicationShutdown
{
  constructor(
    private readonly connection: MongodbConnection,
    private readonly connectOnInit: boolean,
    private readonly pingOnInit: boolean,
    private readonly pingTimeoutMs: number | undefined,
    private readonly unregisterTransactionManager: (() => void) | undefined,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      if (this.connectOnInit) {
        await this.connection.connect();
      }
      if (this.pingOnInit) {
        await this.connection.ping(
          this.pingTimeoutMs !== undefined
            ? {timeoutMs: this.pingTimeoutMs}
            : undefined,
        );
      }
    } catch (error) {
      this.unregisterTransactionManager?.();
      await this.connection.close().catch(() => undefined);
      throw error;
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.unregisterTransactionManager?.();
    await this.connection.close();
  }

  async onApplicationShutdown(): Promise<void> {
    this.unregisterTransactionManager?.();
    await this.connection.close();
  }
}

function buildCoreConnectionProviders(params: {
  readonly connectionName: string;
  readonly optionsToken: symbol;
  readonly isDefaultTransactionManager: boolean | undefined;
}): {
  readonly providers: Provider[];
  readonly exports: symbol[];
} {
  const connectionToken = createMongodbConnectionToken(params.connectionName);
  const clientToken = createMongodbClientToken(params.connectionName);
  const dbToken = createMongodbDbToken(params.connectionName);
  const transactionManagerToken = Symbol(
    `MONGODB_TRANSACTION_MANAGER:${params.connectionName}`,
  );
  const lifecycleToken = Symbol(
    `MONGODB_CONNECTION_LIFECYCLE:${params.connectionName}`,
  );

  const providers: Provider[] = [
    {
      provide: connectionToken,
      inject: [params.optionsToken],
      useFactory: (resolvedOptions: MongodbOptions): MongodbConnection =>
        instantiateMongodbConnection(params.connectionName, resolvedOptions),
    },
    {
      provide: clientToken,
      inject: [connectionToken],
      useFactory: (connection: MongodbConnection): MongoClient =>
        connection.client,
    },
    {
      provide: dbToken,
      inject: [connectionToken],
      useFactory: (connection: MongodbConnection): Db => connection.db,
    },
    {
      provide: transactionManagerToken,
      inject: [connectionToken, params.optionsToken],
      useFactory: (
        connection: MongodbConnection,
        resolvedOptions: MongodbOptions,
      ): MongodbTransactionManager =>
        new MongodbTransactionManager(connection, {
          retryTransientErrors: resolvedOptions.retryTransientErrors ?? false,
        }),
    },
    {
      provide: lifecycleToken,
      inject: [
        connectionToken,
        transactionManagerToken,
        params.optionsToken,
        {token: TransactionManagerRegistry, optional: true},
      ],
      useFactory: (
        connection: MongodbConnection,
        transactionManager: MongodbTransactionManager,
        resolvedOptions: MongodbOptions,
        registry?: TransactionManagerRegistry,
      ): MongodbConnectionLifecycleManager => {
        const pingTimeoutMs = validateOptionalPositiveTimeoutMs(
          resolvedOptions.pingTimeoutMs,
          'MongodbModule pingTimeoutMs',
        );
        const isDefault =
          params.connectionName === DEFAULT_MONGODB_CONNECTION_NAME ||
          params.isDefaultTransactionManager === true;
        const unregister = registry?.register(transactionManager, {isDefault});

        return new MongodbConnectionLifecycleManager(
          connection,
          resolvedOptions.connectOnInit ?? true,
          resolvedOptions.pingOnInit ?? false,
          pingTimeoutMs,
          unregister,
        );
      },
    },
  ];

  return {
    providers,
    exports: [connectionToken, clientToken, dbToken],
  };
}

/**
 * Transport-agnostic NestJS dynamic module managing `MongoClient`, `Db`, `MongodbConnection`,
 * internal `MongodbTransactionManager` (auto-registered into `TransactionManagerRegistry` when
 * `TransactionModule` is present), and session-aware feature `Collection` DI tokens across default
 * and named connections, with automatic startup initialization and idempotent graceful shutdown.
 */
@Module({})
export class MongodbModule {
  /**
   * Synchronously registers a MongoDB connection (`MongoClient`, `Db`, `MongodbConnection`)
   * under `options.connectionName` (defaults to `'default'`).
   */
  static forRoot(options: MongodbModuleOptions): DynamicModule {
    const resolvedConnectionName = normalizeMongodbConnectionName(
      options.connectionName,
    );
    resolveModuleDatabaseName(options);
    validateOptionalPositiveTimeoutMs(
      options.pingTimeoutMs,
      'MongodbModule pingTimeoutMs',
    );

    const optionsToken = Symbol(
      `MONGODB_MODULE_OPTIONS:${resolvedConnectionName}`,
    );
    const core = buildCoreConnectionProviders({
      connectionName: resolvedConnectionName,
      optionsToken,
      isDefaultTransactionManager: options.isDefaultTransactionManager,
    });

    return {
      module: MongodbModule,
      ...(options.isGlobal === true ? {global: true} : {}),
      providers: [
        ...(options.extraProviders ?? []),
        {
          provide: optionsToken,
          useValue: options,
        },
        ...core.providers,
      ],
      exports: core.exports,
    };
  }

  /**
   * Asynchronously registers a MongoDB connection (`useFactory`, `useClass`, or `useExisting`)
   * using a unique internal options symbol per invocation so multiple named connections never collide.
   */
  static forRootAsync(asyncOptions: MongodbModuleAsyncOptions): DynamicModule {
    const resolvedConnectionName = normalizeMongodbConnectionName(
      asyncOptions.connectionName,
    );
    const optionsToken = Symbol(
      `MONGODB_MODULE_OPTIONS:${resolvedConnectionName}`,
    );
    const asyncProviders = createAsyncOptionsProviders({
      caller: 'MongodbModule.forRootAsync',
      optionsToken,
      asyncOptions,
      factoryMethodName: 'createMongodbOptions',
    });
    const core = buildCoreConnectionProviders({
      connectionName: resolvedConnectionName,
      optionsToken,
      isDefaultTransactionManager: asyncOptions.isDefaultTransactionManager,
    });

    return {
      module: MongodbModule,
      ...(asyncOptions.isGlobal === true ? {global: true} : {}),
      imports: [...(asyncOptions.imports ?? [])],
      providers: [
        ...asyncProviders,
        ...(asyncOptions.extraProviders ?? []),
        ...core.providers,
      ],
      exports: core.exports,
    };
  }

  /**
   * Registers a MongoDB connection by injecting `ConfigService` from `@stardustsorcery/nestjs-lib-common`
   * and resolving `uri`, `databaseName`, and `clientOptions` via {@link resolveMongodbConfig}.
   */
  static forRootFromConfig(
    options: MongodbFromConfigOptions = {},
  ): DynamicModule {
    validateOptionalPositiveTimeoutMs(
      options.pingTimeoutMs,
      'MongodbModule pingTimeoutMs',
    );
    const {
      prefix,
      secretsDir,
      clientOptions,
      connectOnInit,
      pingOnInit,
      pingTimeoutMs,
      retryTransientErrors,
      clientFactory,
      ...moduleAsyncExtras
    } = options;

    return MongodbModule.forRootAsync({
      ...moduleAsyncExtras,
      inject: [{token: ConfigService, optional: true}],
      useFactory: (configService?: ConfigReader): MongodbOptions => {
        if (configService === undefined) {
          throw new MongodbConfigError(
            'MongodbModule.forRootFromConfig requires ConfigService (import ConfigModule.forRoot(...) from @stardustsorcery/nestjs-lib-common).',
          );
        }

        const resolved = resolveMongodbConfig(configService, {
          ...(prefix !== undefined ? {prefix} : {}),
          ...(secretsDir !== undefined ? {secretsDir} : {}),
          ...(clientOptions !== undefined ? {clientOptions} : {}),
        });

        return {
          uri: resolved.uri,
          databaseName: resolved.databaseName,
          clientOptions: resolved.clientOptions,
          ...(connectOnInit !== undefined ? {connectOnInit} : {}),
          ...(pingOnInit !== undefined ? {pingOnInit} : {}),
          ...(pingTimeoutMs !== undefined ? {pingTimeoutMs} : {}),
          ...(retryTransientErrors !== undefined ? {retryTransientErrors} : {}),
          ...(clientFactory !== undefined ? {clientFactory} : {}),
        };
      },
    });
  }

  /**
   * Registers and exports session-aware MongoDB `Collection` Proxy providers resolved via
   * `connection.collection(name, options)` for `connectionName` (defaults to `'default'`),
   * injectable via `@InjectMongodbCollection(name, connectionName?)` so repositories never
   * need to manually pass `{ session }` inside `@Transactional()`.
   */
  static forFeature(
    collections: readonly MongodbCollectionInput[],
    connectionName?: string,
  ): DynamicModule {
    const resolvedConnectionName =
      normalizeMongodbConnectionName(connectionName);
    const connectionToken = createMongodbConnectionToken(
      resolvedConnectionName,
    );

    const seenNames = new Set<string>();
    const providers: Provider[] = [];
    const exportedTokens: symbol[] = [];

    for (const entry of collections) {
      const rawName = typeof entry === 'string' ? entry : entry.name;
      const collectionOptions =
        typeof entry === 'string' ? undefined : entry.options;
      const normalizedName = normalizeMongodbCollectionName(rawName);

      if (seenNames.has(normalizedName)) {
        throw new Error(
          `Duplicate MongoDB collection registration "${normalizedName}" for connection "${resolvedConnectionName}".`,
        );
      }
      seenNames.add(normalizedName);

      const collectionToken = createMongodbCollectionToken(
        normalizedName,
        resolvedConnectionName,
      );
      providers.push({
        provide: collectionToken,
        inject: [connectionToken],
        useFactory: (connection: MongodbConnection): Collection =>
          connection.collection(normalizedName, collectionOptions),
      });
      exportedTokens.push(collectionToken);
    }

    return {
      module: MongodbModule,
      providers,
      exports: exportedTokens,
    };
  }
}
