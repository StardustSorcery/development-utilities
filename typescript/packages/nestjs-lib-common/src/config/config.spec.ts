import {randomUUID} from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {Injectable, Module} from '@nestjs/common';
import {Test} from '@nestjs/testing';
import {BaseError, isBaseError} from '@stardustsorcery/lib-common';
import {afterEach, describe, expect, it} from 'vitest';
import {ZodError, z} from 'zod';
import * as nestjsCommonExports from '../index.js';
import {
  ConfigError,
  ConfigModule,
  ConfigService,
  parseConfig,
  resolveEnvOrFileValue,
  type ConfigOptions,
  type ConfigOptionsFactory,
  type ConfigReader,
} from './index.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'nestjs-lib-common-config-test-'),
  );
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      fs.rmSync(dir, {recursive: true, force: true});
    }
  }
});

describe('ConfigError & resolveEnvOrFileValue', () => {
  it('constructs ConfigError extending BaseError (expose: false) with proper subclass name inheritance', () => {
    const cause = new Error('ENOENT');
    const err = new ConfigError('Bad config', {cause});
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(BaseError);
    expect(err).toBeInstanceOf(ConfigError);
    expect(isBaseError(err)).toBe(true);
    expect(err.name).toBe('ConfigError');
    expect(err.category).toBe('INTERNAL');
    expect(err.code).toBe('CONFIG_ERROR');
    expect(err.expose).toBe(false);
    expect(err.retryable).toBe(false);
    expect(err.cause).toBe(cause);

    class SubConfigError extends ConfigError {}
    const sub = new SubConfigError('Sub error');
    expect(sub).toBeInstanceOf(BaseError);
    expect(sub).toBeInstanceOf(ConfigError);
    expect(isBaseError(sub)).toBe(true);
    expect(sub.name).toBe('SubConfigError');
    expect(sub.expose).toBe(false);
  });

  it('does not export removed YAGNI tokens (CONFIG_SERVICE_TOKEN, InjectConfig)', () => {
    expect('CONFIG_SERVICE_TOKEN' in nestjsCommonExports).toBe(false);
    expect('InjectConfig' in nestjsCommonExports).toBe(false);
  });

  it('resolves unprefixed and prefixed env vars, *_FILE files, and Kubernetes ..data symlinked SECRETS_DIR', () => {
    const dir = createTempDir();
    const explicitFile = path.join(dir, 'explicit-user.txt');
    fs.writeFileSync(explicitFile, '  svc_user \n', 'utf8');

    const unprefixedFile = path.join(dir, 'api-token.txt');
    const apiToken = randomUUID();
    fs.writeFileSync(unprefixedFile, `  ${apiToken}  \r\n`, 'utf8');

    // Simulate Kubernetes Secret volume layout: secretsDir/<key> -> ..data/<key> -> ..2026_12_28/<key>
    const k8sMountDir = path.join(dir, 'k8s-secret');
    const versionedDir = path.join(k8sMountDir, '..2026_12_28_10_00');
    const paddedK8sPassword = `  ${randomUUID()}  `;
    fs.mkdirSync(versionedDir, {recursive: true});
    fs.writeFileSync(
      path.join(versionedDir, 'password'),
      `${paddedK8sPassword}\r\n`,
      'utf8',
    );
    fs.writeFileSync(
      path.join(versionedDir, 'auth-source'),
      '  admin  \n',
      'utf8',
    );
    fs.writeFileSync(path.join(versionedDir, 'replica-set'), '\n', 'utf8');
    fs.symlinkSync('..2026_12_28_10_00', path.join(k8sMountDir, '..data'));
    fs.symlinkSync(
      path.join('..data', 'password'),
      path.join(k8sMountDir, 'password'),
    );
    fs.symlinkSync(
      path.join('..data', 'auth-source'),
      path.join(k8sMountDir, 'auth-source'),
    );
    fs.symlinkSync(
      path.join('..data', 'replica-set'),
      path.join(k8sMountDir, 'replica-set'),
    );

    const env = {
      PORT: '  8080 ',
      API_TOKEN_FILE: unprefixedFile,
      ACTIVITY_STORE_MONGODB_HOST: '  mongo.example.com  ',
      ACTIVITY_STORE_MONGODB_USERNAME_FILE: explicitFile,
      ACTIVITY_STORE_MONGODB_SECRETS_DIR: k8sMountDir,
    };

    // Unprefixed lookup
    expect(resolveEnvOrFileValue('PORT', {env})).toBe('8080');
    expect(
      resolveEnvOrFileValue('API_TOKEN', {
        env,
        trimMode: 'trailing-newline',
      }),
    ).toBe(`  ${apiToken}  `);
    expect(
      resolveEnvOrFileValue('API_TOKEN', {
        env,
        trimMode: 'none',
      }),
    ).toBe(`  ${apiToken}  \r\n`);

    // Prefixed lookup
    expect(
      resolveEnvOrFileValue('HOST', {
        env,
        prefix: 'ACTIVITY_STORE_MONGODB',
      }),
    ).toBe('mongo.example.com');

    expect(
      resolveEnvOrFileValue('USERNAME', {
        env,
        prefix: 'ACTIVITY_STORE_MONGODB_',
      }),
    ).toBe('svc_user');

    expect(
      resolveEnvOrFileValue('PASSWORD', {
        env,
        prefix: 'ACTIVITY_STORE_MONGODB',
        trimMode: 'trailing-newline',
      }),
    ).toBe(paddedK8sPassword);

    // secretFileName: false disables secretsDir lookup
    expect(
      resolveEnvOrFileValue('PASSWORD', {
        env,
        prefix: 'ACTIVITY_STORE_MONGODB',
        secretFileName: false,
      }),
    ).toBeUndefined();

    // Default kebab-case filename lookup in secretsDir (AUTH_SOURCE -> auth-source)
    expect(
      resolveEnvOrFileValue('AUTH_SOURCE', {
        env,
        prefix: 'ACTIVITY_STORE_MONGODB',
      }),
    ).toBe('admin');

    // Empty optional secret file in secretsDir yields undefined
    expect(
      resolveEnvOrFileValue('REPLICA_SET', {
        env,
        prefix: 'ACTIVITY_STORE_MONGODB',
      }),
    ).toBeUndefined();
  });

  it('caches file reads via fileCache option across trimModes', () => {
    const dir = createTempDir();
    const secretFile = path.join(dir, 'cached-secret.txt');
    const initialSecret = randomUUID();
    const updatedSecret = randomUUID();
    fs.writeFileSync(secretFile, `  ${initialSecret}  \n`, 'utf8');

    const fileCache = new Map<string, string>();
    const env = {APP_SECRET_FILE: secretFile};

    expect(
      resolveEnvOrFileValue('SECRET', {
        env,
        prefix: 'APP',
        trimMode: 'trailing-newline',
        fileCache,
      }),
    ).toBe(`  ${initialSecret}  `);
    expect(fileCache.size).toBe(1);

    // Overwrite on disk; cached read must still return original raw content
    fs.writeFileSync(secretFile, `  ${updatedSecret}  \n`, 'utf8');
    expect(
      resolveEnvOrFileValue('SECRET', {
        env,
        prefix: 'APP',
        trimMode: 'trim',
        fileCache,
      }),
    ).toBe(initialSecret);
  });

  it('throws ConfigError on conflicting <KEY> and <KEY>_FILE, unreadable/empty *_FILE, invalid secretsDir, or bad identifiers', () => {
    const dir = createTempDir();
    const validFile = path.join(dir, 'secret.txt');
    const emptyFile = path.join(dir, 'empty.txt');
    fs.writeFileSync(validFile, `${randomUUID()}\n`, 'utf8');
    fs.writeFileSync(emptyFile, '\r\n', 'utf8');

    expect(() =>
      resolveEnvOrFileValue('PASSWORD', {
        env: {
          DB_PASSWORD: randomUUID(),
          DB_PASSWORD_FILE: validFile,
        },
        prefix: 'DB',
        trimMode: 'trailing-newline',
      }),
    ).toThrow(ConfigError);

    expect(() =>
      resolveEnvOrFileValue('PASSWORD', {
        env: {
          DB_PASSWORD_FILE: path.join(dir, 'does-not-exist.txt'),
        },
        prefix: 'DB',
      }),
    ).toThrow(/Failed to read secret file/);

    expect(() =>
      resolveEnvOrFileValue('URI', {
        env: {
          DB_URI_FILE: emptyFile,
        },
        prefix: 'DB',
      }),
    ).toThrow(/is empty/);

    expect(() =>
      resolveEnvOrFileValue('URI', {
        env: {},
        secretsDir: path.join(dir, 'missing-dir'),
      }),
    ).toThrow(/cannot be accessed/);

    expect(() =>
      resolveEnvOrFileValue('URI', {
        env: {},
        secretsDir: validFile,
      }),
    ).toThrow(/not a directory/);

    fs.mkdirSync(path.join(dir, 'uri'));
    expect(() =>
      resolveEnvOrFileValue('URI', {
        env: {},
        secretsDir: dir,
      }),
    ).toThrow(/not a regular file/);

    expect(() => resolveEnvOrFileValue('   ', {env: {}})).toThrow(ConfigError);
    expect(() =>
      resolveEnvOrFileValue('KEY', {env: {}, prefix: '123-bad'}),
    ).toThrow(ConfigError);
    expect(() =>
      resolveEnvOrFileValue('KEY', {
        env: {},
        prefix: 'APP',
        secretFileName: '   ',
      }),
    ).toThrow(ConfigError);
  });
});

describe('ConfigService, Zod v4 parsing & ConfigModule', () => {
  it('supports Zod-backed typed getters (string, secret, number, int, boolean, has), secretsDir precedence, and file cache management', () => {
    const dir = createTempDir();
    const secretFile = path.join(dir, 'db-password');
    const firstSecret = randomUUID();
    const rotatedSecret = randomUUID();
    const thirdSecret = randomUUID();
    fs.writeFileSync(secretFile, `  ${firstSecret}  \r\n`, 'utf8');

    const svc = new ConfigService({
      env: {
        APP_NAME: '  vtuber-api  ',
        APP_PORT: '3000',
        APP_NEG_ZERO: '-0',
        APP_RATIO: '0.75',
        APP_SCIENTIFIC: '1.5e2',
        APP_ENABLED: 'YES',
        APP_DISABLED: 'No',
        APP_FLAG_ONE: '1',
        APP_FLAG_ZERO: '0',
        APP_FLAG_TRUE: '  True  ',
        APP_FLAG_FALSE: 'false',
        APP_BAD_INT: '3.14',
        APP_UNSAFE_INT: '9007199254740993',
        APP_HEX_INT: '0x10',
        APP_BAD_NUM: 'not-a-number',
        APP_INF_NUM: 'Infinity',
        APP_WHITESPACE_ONLY: '   ',
        APP_BAD_BOOL: 'maybe',
        APP_DB_PASSWORD_FILE: secretFile,
      },
      prefix: 'APP',
    });
    const config: ConfigReader = svc;

    expect(config.has('NAME')).toBe(true);
    expect(config.has('MISSING')).toBe(false);
    expect(config.getString('NAME')).toBe('vtuber-api');
    expect(config.getRequiredString('NAME')).toBe('vtuber-api');
    expect(config.getString('MISSING')).toBeUndefined();
    expect(() => config.getRequiredString('MISSING')).toThrow(ConfigError);

    expect(config.getSecret('DB_PASSWORD')).toBe(`  ${firstSecret}  `);
    expect(config.getRequiredSecret('DB_PASSWORD')).toBe(`  ${firstSecret}  `);
    expect(config.getSecret('MISSING_SECRET')).toBeUndefined();
    expect(() => config.getRequiredSecret('MISSING_SECRET')).toThrow(
      ConfigError,
    );

    expect(config.getInt('PORT', {min: 1, max: 65535})).toBe(3000);
    expect(Object.is(config.getInt('NEG_ZERO'), 0)).toBe(true);
    expect(config.getInt('MISSING')).toBeUndefined();
    expect(() => config.getInt('PORT', {min: 4000})).toThrow(ConfigError);
    expect(() => config.getInt('PORT', {max: 2000})).toThrow(ConfigError);
    expect(() => config.getInt('BAD_INT')).toThrow(ConfigError);
    expect(() => config.getInt('UNSAFE_INT')).toThrow(ConfigError);
    expect(() => config.getInt('HEX_INT')).toThrow(ConfigError);
    expect(() => config.getInt('WHITESPACE_ONLY', {trimMode: 'none'})).toThrow(
      ConfigError,
    );

    expect(config.getNumber('RATIO', {min: 0, max: 1})).toBe(0.75);
    expect(config.getNumber('SCIENTIFIC')).toBe(150);
    expect(Object.is(config.getNumber('NEG_ZERO'), 0)).toBe(true);
    expect(config.getNumber('MISSING')).toBeUndefined();
    expect(() => config.getNumber('RATIO', {max: 0.5})).toThrow(ConfigError);
    expect(() => config.getNumber('BAD_NUM')).toThrow(ConfigError);
    expect(() => config.getNumber('INF_NUM')).toThrow(ConfigError);
    expect(() =>
      config.getNumber('WHITESPACE_ONLY', {trimMode: 'none'}),
    ).toThrow(ConfigError);

    expect(config.getBoolean('ENABLED')).toBe(true);
    expect(config.getBoolean('DISABLED')).toBe(false);
    expect(config.getBoolean('FLAG_ONE')).toBe(true);
    expect(config.getBoolean('FLAG_ZERO')).toBe(false);
    expect(config.getBoolean('FLAG_TRUE', {trimMode: 'none'})).toBe(true);
    expect(config.getBoolean('FLAG_FALSE')).toBe(false);
    expect(config.getBoolean('MISSING')).toBeUndefined();
    expect(() => config.getBoolean('BAD_BOOL')).toThrow(ConfigError);

    // File caching (default cacheFiles: true) + clearCache() proven via physical unlink & rotation
    fs.unlinkSync(secretFile);
    expect(svc.getSecret('DB_PASSWORD')).toBe(`  ${firstSecret}  `);
    expect(svc.getString('DB_PASSWORD')).toBe(firstSecret);

    svc.clearCache();
    expect(() => svc.getSecret('DB_PASSWORD')).toThrow(ConfigError);

    fs.writeFileSync(secretFile, `  ${rotatedSecret}  \n`, 'utf8');
    expect(svc.getSecret('DB_PASSWORD')).toBe(`  ${rotatedSecret}  `);

    // cacheFiles: false reads directly from disk every time
    const uncached = new ConfigService({
      env: {APP_DB_PASSWORD_FILE: secretFile},
      prefix: 'APP',
      cacheFiles: false,
    });
    expect(uncached.getSecret('DB_PASSWORD')).toBe(`  ${rotatedSecret}  `);
    fs.writeFileSync(secretFile, `  ${thirdSecret}  \n`, 'utf8');
    expect(uncached.getSecret('DB_PASSWORD')).toBe(`  ${thirdSecret}  `);

    // 3-tier secretsDir precedence: per-call options.secretsDir > <PREFIX>_SECRETS_DIR > ConfigOptions.secretsDir
    const defaultK8sDir = createTempDir();
    const envK8sDir = createTempDir();
    const callK8sDir = createTempDir();
    const defaultDirKey = randomUUID();
    const envDirKey = randomUUID();
    const callDirKey = randomUUID();
    fs.writeFileSync(
      path.join(defaultK8sDir, 'api-key'),
      `${defaultDirKey}\n`,
      'utf8',
    );
    fs.writeFileSync(path.join(envK8sDir, 'api-key'), `${envDirKey}\n`, 'utf8');
    fs.writeFileSync(
      path.join(callK8sDir, 'api-key'),
      `${callDirKey}\n`,
      'utf8',
    );

    const withDefaultOnly = new ConfigService({
      env: {GLOBAL_FLAG: 'yes'},
      prefix: 'SVC',
      secretsDir: defaultK8sDir,
    });
    expect(withDefaultOnly.getString('API_KEY')).toBe(defaultDirKey);
    expect(withDefaultOnly.getBoolean('GLOBAL_FLAG', {prefix: undefined})).toBe(
      true,
    );

    const withEnvOverride = new ConfigService({
      env: {SVC_SECRETS_DIR: envK8sDir},
      prefix: 'SVC',
      secretsDir: defaultK8sDir,
    });
    expect(withEnvOverride.getString('API_KEY')).toBe(envDirKey);
    expect(withEnvOverride.getString('API_KEY', {secretsDir: callK8sDir})).toBe(
      callDirKey,
    );
  });

  it('validates structured config objects via config.parse / parseConfig and wraps ZodError into ConfigError', () => {
    const DatabaseSchema = z.strictObject({
      host: z.string().min(1),
      port: z.coerce.number().int().min(1).max(65535),
      tls: z.stringbool({
        truthy: ['true', '1', 'yes'],
        falsy: ['false', '0', 'no'],
      }),
    });

    const svc = new ConfigService({
      env: {
        DB_HOST: 'db.example.com',
        DB_PORT: '5432',
        DB_TLS: 'yes',
      },
      prefix: 'DB',
    });
    const reader: ConfigReader = svc;

    const parsed = reader.parse(
      DatabaseSchema,
      {
        host: reader.getString('HOST'),
        port: reader.getString('PORT'),
        tls: reader.getString('TLS'),
      },
      'database',
    );
    expect(parsed).toEqual({
      host: 'db.example.com',
      port: 5432,
      tls: true,
    });

    let caught: unknown;
    try {
      parseConfig(
        DatabaseSchema,
        {
          host: '',
          port: '99999',
          tls: 'nope',
        },
        'database',
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ConfigError);
    if (caught instanceof ConfigError) {
      expect(caught.message).toContain('database');
      expect(caught.message).toContain('port');
      expect(caught.cause).toBeInstanceOf(ZodError);
      expect(caught.expose).toBe(false);
      expect(caught.issues?.map(issue => issue.path)).toEqual([
        'host',
        'port',
        'tls',
      ]);
    }
  });

  it('provides ConfigService by class token via ConfigModule.forRoot and forRootAsync', async () => {
    @Injectable()
    class ConsumerService {
      constructor(public readonly config: ConfigService) {}
    }

    @Module({
      providers: [ConsumerService],
      exports: [ConsumerService],
    })
    class ConsumerModule {}

    const rootModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          prefix: 'SVC',
          env: {SVC_HOST: '127.0.0.1', SVC_PORT: '9090'},
        }),
        ConsumerModule,
      ],
    }).compile();

    try {
      const consumer = rootModule.get(ConsumerService);
      expect(consumer.config).toBe(rootModule.get(ConfigService));
      expect(consumer.config.getRequiredString('HOST')).toBe('127.0.0.1');
      expect(consumer.config.getInt('PORT')).toBe(9090);
    } finally {
      await rootModule.close();
    }

    @Injectable()
    class TestConfigOptionsFactory implements ConfigOptionsFactory {
      createConfigOptions(): ConfigOptions {
        return {
          prefix: 'ASYNC',
          env: {ASYNC_DEBUG: 'true'},
        };
      }
    }

    const asyncClassModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRootAsync({
          useClass: TestConfigOptionsFactory,
        }),
        ConsumerModule,
      ],
    }).compile();

    try {
      const consumer = asyncClassModule.get(ConsumerService);
      expect(consumer.config.getBoolean('DEBUG')).toBe(true);
    } finally {
      await asyncClassModule.close();
    }

    const asyncFactoryModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRootAsync({
          isGlobal: false,
          useFactory: (): ConfigOptions => ({
            env: {RAW_KEY: 'hello'},
          }),
        }),
      ],
    }).compile();

    try {
      expect(
        asyncFactoryModule.get(ConfigService).getRequiredString('RAW_KEY'),
      ).toBe('hello');
    } finally {
      await asyncFactoryModule.close();
    }

    @Module({
      providers: [TestConfigOptionsFactory],
      exports: [TestConfigOptionsFactory],
    })
    class ExistingConfigFactoryModule {}

    const asyncExistingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRootAsync({
          imports: [ExistingConfigFactoryModule],
          useExisting: TestConfigOptionsFactory,
        }),
        ConsumerModule,
      ],
    }).compile();

    try {
      expect(
        asyncExistingModule.get(ConsumerService).config.getBoolean('DEBUG'),
      ).toBe(true);
    } finally {
      await asyncExistingModule.close();
    }

    expect(() => ConfigModule.forRootAsync({})).toThrow(
      'ConfigModule.forRootAsync requires exactly one of "useFactory", "useClass", or "useExisting".',
    );
  });
});
