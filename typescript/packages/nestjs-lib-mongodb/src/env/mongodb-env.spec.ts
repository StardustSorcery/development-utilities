import {randomUUID} from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  ConfigError,
  ConfigService,
  type ProcessEnvLike,
} from '@stardustsorcery/nestjs-lib-common';
import {MongoClient} from 'mongodb';
import {afterEach, describe, expect, it, vi} from 'vitest';
import * as envExports from './index.js';
import {
  DEFAULT_MONGODB_ENV_PREFIX,
  DEFAULT_MONGODB_PORT,
  MongodbConfigError,
  extractDatabaseNameFromMongodbUri,
  resolveMongodbConfig,
  type ResolveMongodbEnvOptions,
  type ResolvedMongodbEnv,
} from './index.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'nestjs-lib-mongodb-test-'),
  );
  tempDirs.push(dir);
  return dir;
}

function resolveFromEnv(
  env: ProcessEnvLike,
  options?: ResolveMongodbEnvOptions,
): ResolvedMongodbEnv {
  return resolveMongodbConfig(new ConfigService({env}), options);
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      fs.rmSync(dir, {recursive: true, force: true});
    }
  }
});

describe('MongodbConfigError & env public API surface', () => {
  it('extends ConfigError (BaseError) with expose: false and omits deleted resolveMongodbEnv / resolveMongodbEnvValue wrappers', () => {
    expect(DEFAULT_MONGODB_ENV_PREFIX).toBe('MONGODB');
    expect(DEFAULT_MONGODB_PORT).toBe(27017);
    expect('resolveMongodbEnv' in envExports).toBe(false);
    expect('resolveMongodbEnvValue' in envExports).toBe(false);

    const cause = new Error('underlying fs failure');
    const error = new MongodbConfigError('invalid mongodb setting', {cause});

    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(ConfigError);
    expect(error).toBeInstanceOf(MongodbConfigError);
    expect(error.name).toBe('MongodbConfigError');
    expect(error.expose).toBe(false);
    expect(error.cause).toBe(cause);
  });
});

describe('extractDatabaseNameFromMongodbUri', () => {
  it('extracts decoded database names from single-host, multi-host replicaSet, and SRV URIs', () => {
    expect(
      extractDatabaseNameFromMongodbUri(
        'mongodb://localhost:27017/vtuber_activity_store',
      ),
    ).toBe('vtuber_activity_store');

    expect(
      extractDatabaseNameFromMongodbUri(
        'mongodb://mongo-0.example.com:27017,mongo-1.example.com:27017/statement%5Fdb?replicaSet=rs0',
      ),
    ).toBe('statement_db');

    expect(
      extractDatabaseNameFromMongodbUri(
        'mongodb+srv://cluster0.example.mongodb.net/prod_db?retryWrites=true',
      ),
    ).toBe('prod_db');

    expect(
      extractDatabaseNameFromMongodbUri('mongodb://localhost:27017/?tls=true'),
    ).toBeUndefined();
    expect(
      extractDatabaseNameFromMongodbUri('mongodb://localhost:27017'),
    ).toBeUndefined();
  });

  it('rejects non-MongoDB schemes or malformed URIs with MongodbConfigError', () => {
    expect(() =>
      extractDatabaseNameFromMongodbUri('postgres://localhost:5432/db'),
    ).toThrow(MongodbConfigError);
    expect(() => extractDatabaseNameFromMongodbUri('mongodb:///db')).toThrow(
      MongodbConfigError,
    );
    expect(() =>
      extractDatabaseNameFromMongodbUri('mongodb://localhost:27017/a/b'),
    ).toThrow(MongodbConfigError);
  });
});

describe('resolveMongodbConfig', () => {
  it('resolves MongoDB options via ConfigService default kebab-case secretFileName mapping and reuses file caching', () => {
    const secretsDir = createTempDir();
    const passwordPath = path.join(secretsDir, 'password');
    const initialTestPassword = randomUUID();
    const rotatedTestPassword = randomUUID();
    fs.writeFileSync(
      path.join(secretsDir, 'host'),
      'mongo-cached.example.com\n',
      'utf8',
    );
    fs.writeFileSync(path.join(secretsDir, 'database'), 'cached_db\n', 'utf8');
    fs.writeFileSync(
      path.join(secretsDir, 'username'),
      'cached_user\n',
      'utf8',
    );
    fs.writeFileSync(passwordPath, `${initialTestPassword}\n`, 'utf8');

    const configService = new ConfigService({
      env: {
        ACTIVITY_STORE_MONGODB_SECRETS_DIR: secretsDir,
        ACTIVITY_STORE_MONGODB_DIRECT_CONNECTION: 'yes',
        ACTIVITY_STORE_MONGODB_REPLICA_SET: 'rs0',
      },
      cacheFiles: true,
    });

    const first = resolveMongodbConfig(configService, {
      prefix: 'ACTIVITY_STORE_MONGODB',
    });

    expect(first).toEqual({
      mode: 'discrete',
      uri: 'mongodb://mongo-cached.example.com:27017/cached_db',
      databaseName: 'cached_db',
      clientOptions: {
        auth: {
          username: 'cached_user',
          password: initialTestPassword,
        },
        replicaSet: 'rs0',
        directConnection: true,
      },
    });

    fs.writeFileSync(passwordPath, `${rotatedTestPassword}\n`, 'utf8');

    const second = resolveMongodbConfig(configService, {
      prefix: 'ACTIVITY_STORE_MONGODB',
    });
    expect(second.clientOptions.auth?.password).toBe(initialTestPassword);

    configService.clearCache();
    const third = resolveMongodbConfig(configService, {
      prefix: 'ACTIVITY_STORE_MONGODB',
    });
    expect(third.clientOptions.auth?.password).toBe(rotatedTestPassword);
  });

  it('supports URI mode with database extraction, DATABASE override, and option overrides', () => {
    const resolvedFromUri = resolveFromEnv({
      MONGODB_URI:
        'mongodb://mongo-0.example.com:27017,mongo-1.example.com:27017/uri_db?replicaSet=rs0',
      MONGODB_MAX_POOL_SIZE: '25',
      MONGODB_MIN_POOL_SIZE: '5',
      MONGODB_CONNECT_TIMEOUT_MS: '4000',
      MONGODB_SERVER_SELECTION_TIMEOUT_MS: '5000',
      MONGODB_APP_NAME: 'activity-management-api',
    });

    expect(resolvedFromUri).toEqual({
      mode: 'uri',
      uri: 'mongodb://mongo-0.example.com:27017,mongo-1.example.com:27017/uri_db?replicaSet=rs0',
      databaseName: 'uri_db',
      clientOptions: {
        appName: 'activity-management-api',
        maxPoolSize: 25,
        minPoolSize: 5,
        connectTimeoutMS: 4000,
        serverSelectionTimeoutMS: 5000,
      },
    });

    const overriddenDb = resolveFromEnv(
      {
        ACTIVITY_STORE_MONGODB_URI: 'mongodb://localhost:27017',
        ACTIVITY_STORE_MONGODB_DATABASE: 'vtuber_database_activity_store',
        ACTIVITY_STORE_MONGODB_DIRECT_CONNECTION: 'true',
      },
      {
        prefix: 'ACTIVITY_STORE_MONGODB',
        clientOptions: {retryWrites: true},
      },
    );

    expect(overriddenDb.mode).toBe('uri');
    expect(overriddenDb.databaseName).toBe('vtuber_database_activity_store');
    expect(overriddenDb.clientOptions).toEqual({
      directConnection: true,
      retryWrites: true,
    });
  });

  it('builds discrete options safely passing special-character passwords via MongoClientOptions.auth (accepted by MongoClient)', async () => {
    const dir = createTempDir();
    const passwordSeed = randomUUID();
    const specialPassword = `  ${passwordSeed}:/?#%20!$&'()*+,;=  `;
    const passwordFile = path.join(dir, 'mongo-password');
    fs.writeFileSync(passwordFile, `${specialPassword}\n`, 'utf8');

    const caFile = path.join(dir, 'ca.pem');
    const certKeyFile = path.join(dir, 'client.pem');

    const resolved = resolveFromEnv(
      {
        ACTIVITY_STORE_MONGODB_HOSTS:
          'mongo-0.example.com, mongo-1.example.com:27018, [::1]:27019, ::1',
        ACTIVITY_STORE_MONGODB_PORT: '27017',
        ACTIVITY_STORE_MONGODB_DATABASE: 'vtuber_database_activity_store',
        ACTIVITY_STORE_MONGODB_USERNAME: 'vtdb@example.com',
        ACTIVITY_STORE_MONGODB_PASSWORD_FILE: passwordFile,
        ACTIVITY_STORE_MONGODB_AUTH_SOURCE: 'admin',
        ACTIVITY_STORE_MONGODB_REPLICA_SET: 'rs0',
        ACTIVITY_STORE_MONGODB_DIRECT_CONNECTION: '0',
        ACTIVITY_STORE_MONGODB_TLS: '1',
        ACTIVITY_STORE_MONGODB_TLS_CA_FILE: caFile,
        ACTIVITY_STORE_MONGODB_TLS_CERT_KEY_FILE: certKeyFile,
        ACTIVITY_STORE_MONGODB_APP_NAME: 'vtuber-activity-api',
        ACTIVITY_STORE_MONGODB_MAX_POOL_SIZE: '30',
        ACTIVITY_STORE_MONGODB_MIN_POOL_SIZE: '2',
        ACTIVITY_STORE_MONGODB_CONNECT_TIMEOUT_MS: '3000',
        ACTIVITY_STORE_MONGODB_SERVER_SELECTION_TIMEOUT_MS: '4500',
      },
      {prefix: 'ACTIVITY_STORE_MONGODB'},
    );

    expect(resolved.mode).toBe('discrete');
    expect(resolved.uri).toBe(
      'mongodb://mongo-0.example.com:27017,mongo-1.example.com:27018,[::1]:27019,[::1]:27017/vtuber_database_activity_store',
    );
    expect(resolved.uri).not.toContain('vtdb@example.com');
    expect(resolved.uri).not.toContain(passwordSeed);
    expect(resolved.databaseName).toBe('vtuber_database_activity_store');
    expect(resolved.clientOptions).toEqual({
      auth: {
        username: 'vtdb@example.com',
        password: specialPassword,
      },
      authSource: 'admin',
      replicaSet: 'rs0',
      directConnection: false,
      tls: true,
      tlsCAFile: caFile,
      tlsCertificateKeyFile: certKeyFile,
      appName: 'vtuber-activity-api',
      maxPoolSize: 30,
      minPoolSize: 2,
      connectTimeoutMS: 3000,
      serverSelectionTimeoutMS: 4500,
    });

    const {
      tls: _tls,
      tlsCAFile: _ca,
      tlsCertificateKeyFile: _cert,
      ...nonTlsClientOptions
    } = resolved.clientOptions;
    const client = new MongoClient(resolved.uri, nonTlsClientOptions);
    try {
      expect(client.options.credentials?.username).toBe('vtdb@example.com');
      expect(client.options.credentials?.password).toBe(specialPassword);
      expect(client.options.credentials?.source).toBe('admin');
      expect(client.options.replicaSet).toBe('rs0');
      expect(client.options.maxPoolSize).toBe(30);
      expect(client.options.minPoolSize).toBe(2);
    } finally {
      await client.close();
    }
  });

  it('resolves full discrete configuration from a mounted Kubernetes secretsDir', () => {
    const secretsDir = createTempDir();
    const k8sSecretPassword = randomUUID();
    const files: Record<string, string> = {
      host: 'mongodb-headless.example.com\n',
      port: '27017\n',
      database: 'vtuber_database_activity_store\n',
      username: 'vtdb_k8s\n',
      password: `${k8sSecretPassword}\r\n`,
      'auth-source': 'admin\n',
      'replica-set': 'rs0\n',
      'direct-connection': 'false\n',
      tls: 'true\n',
      'tls-ca-file': '/etc/mongo-tls/ca.crt\n',
      'tls-cert-key-file': '/etc/mongo-tls/client.pem\n',
      'app-name': 'vtdb-k8s-pod\n',
    };
    for (const [name, content] of Object.entries(files)) {
      fs.writeFileSync(path.join(secretsDir, name), content, 'utf8');
    }

    const resolved = resolveFromEnv({}, {secretsDir});
    expect(resolved).toEqual({
      mode: 'discrete',
      uri: 'mongodb://mongodb-headless.example.com:27017/vtuber_database_activity_store',
      databaseName: 'vtuber_database_activity_store',
      clientOptions: {
        auth: {
          username: 'vtdb_k8s',
          password: k8sSecretPassword,
        },
        authSource: 'admin',
        replicaSet: 'rs0',
        directConnection: false,
        tls: true,
        tlsCAFile: '/etc/mongo-tls/ca.crt',
        tlsCertificateKeyFile: '/etc/mongo-tls/client.pem',
        appName: 'vtdb-k8s-pod',
      },
    });
  });

  it('validates missing endpoints, unpaired credentials, invalid ports/hosts/databases/booleans/pools, and conflicting HOST/HOSTS via Zod -> MongodbConfigError', () => {
    expect(() => resolveFromEnv({})).toThrow(MongodbConfigError);
    expect(() => resolveFromEnv({})).toThrow(/Missing MongoDB connection/);

    expect(() =>
      resolveFromEnv({
        MONGODB_HOST: 'localhost',
        MONGODB_HOSTS: 'localhost:27017',
        MONGODB_DATABASE: 'test_db',
      }),
    ).toThrow(/either MONGODB_HOST or MONGODB_HOSTS/);

    expect(() =>
      resolveFromEnv({
        MONGODB_HOST: 'localhost',
      }),
    ).toThrow(/Missing MongoDB database name/);

    expect(() =>
      resolveFromEnv({
        MONGODB_URI: 'mongodb://localhost:27017',
      }),
    ).toThrow(/Missing MongoDB database name/);

    expect(() =>
      resolveFromEnv({
        MONGODB_HOST: 'localhost',
        MONGODB_DATABASE: 'invalid.db.name',
      }),
    ).toThrow(MongodbConfigError);

    expect(() =>
      resolveFromEnv({
        MONGODB_HOST: 'localhost:99999',
        MONGODB_DATABASE: 'test_db',
      }),
    ).toThrow(MongodbConfigError);

    expect(() =>
      resolveFromEnv({
        MONGODB_HOST: 'localhost',
        MONGODB_DATABASE: 'test_db',
        MONGODB_USERNAME: 'only-user',
      }),
    ).toThrow(/USERNAME and PASSWORD must both be provided/);

    expect(() =>
      resolveFromEnv({
        MONGODB_HOST: 'localhost',
        MONGODB_DATABASE: 'test_db',
        MONGODB_PORT: '70000',
      }),
    ).toThrow(MongodbConfigError);

    expect(() =>
      resolveFromEnv({
        MONGODB_HOST: 'localhost',
        MONGODB_DATABASE: 'test_db',
        MONGODB_TLS: 'not-a-boolean',
      }),
    ).toThrow(MongodbConfigError);

    expect(() =>
      resolveFromEnv({
        MONGODB_HOST: 'localhost',
        MONGODB_DATABASE: 'test_db',
        MONGODB_MAX_POOL_SIZE: '5',
        MONGODB_MIN_POOL_SIZE: '10',
      }),
    ).toThrow(/MIN_POOL_SIZE/);
  });
});
