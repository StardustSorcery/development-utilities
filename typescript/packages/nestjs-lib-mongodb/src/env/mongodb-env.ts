import {extractValidationIssues} from '@stardustsorcery/lib-common';
import {
  ConfigError,
  type ConfigErrorOptions,
  type ConfigReader,
  type ConfigValueLookupOptions,
} from '@stardustsorcery/nestjs-lib-common';
import type {MongoClientOptions} from 'mongodb';
import {z} from 'zod';
import {MongodbDatabaseNameSchema} from '../internal/schemas.js';

/**
 * Default environment variable prefix for MongoDB configuration (`MONGODB_*`).
 */
export const DEFAULT_MONGODB_ENV_PREFIX = 'MONGODB';

/**
 * Default MongoDB TCP port used in discrete `HOST` / `HOSTS` mode.
 */
export const DEFAULT_MONGODB_PORT = 27017;

/**
 * Error thrown when MongoDB environment variables, `*_FILE` secret paths,
 * mounted `secretsDir` entries, or connection options are invalid or conflicting.
 *
 * Extends {@link ConfigError} (`BaseError`, `expose: false`) from `@stardustsorcery/nestjs-lib-common`.
 */
export class MongodbConfigError extends ConfigError {
  constructor(message: string, options?: ConfigErrorOptions) {
    super(message, {
      ...options,
      code: options?.code ?? 'MONGODB_CONFIG_ERROR',
    });
  }
}

/**
 * Connection configuration mode resolved by {@link resolveMongodbConfig}.
 */
export type MongodbEnvMode = 'uri' | 'discrete';

/**
 * Options for {@link resolveMongodbConfig}.
 */
export interface ResolveMongodbEnvOptions {
  /**
   * Environment variable prefix (e.g. `'MONGODB'` or `'ACTIVITY_STORE_MONGODB'`).
   *
   * @default 'MONGODB'
   */
  readonly prefix?: string;
  /**
   * Optional mounted Kubernetes Secret directory path (overrides `<PREFIX>_SECRETS_DIR`).
   */
  readonly secretsDir?: string;
  /**
   * Optional programmatic `MongoClientOptions` overrides merged onto the resolved options.
   */
  readonly clientOptions?: MongoClientOptions;
}

/**
 * Validated MongoDB connection configuration produced by {@link resolveMongodbConfig}.
 * Directly compatible with `MongodbModule.forRoot(...)`, `MongodbModule.forRootAsync(...)`, and `MongodbModule.forRootFromConfig(...)`.
 */
export interface ResolvedMongodbEnv {
  /** Whether the endpoint was resolved from `URI` or discrete `HOST` / `HOSTS` parameters. */
  readonly mode: MongodbEnvMode;
  /** MongoDB connection URI (`mongodb://...` or `mongodb+srv://...`). */
  readonly uri: string;
  /** Target MongoDB database name. */
  readonly databaseName: string;
  /** Resolved `MongoClientOptions` including safe `auth` credentials, TLS, pool, and timeout settings. */
  readonly clientOptions: MongoClientOptions;
}

function throwZodAsMongodbConfigError(error: z.ZodError): never {
  const issues = extractValidationIssues(error);
  const message =
    issues !== undefined && issues.length > 0
      ? issues.map(issue => issue.message).join('; ')
      : error.message;
  throw new MongodbConfigError(message, {
    cause: error,
    ...(issues !== undefined ? {issues} : {}),
  });
}

function parseWithMongodbConfigError<TSchema extends z.ZodType>(
  schema: TSchema,
  input: unknown,
): z.output<TSchema> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throwZodAsMongodbConfigError(result.error);
  }
  return result.data;
}

function wrapConfigError<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof MongodbConfigError) {
      throw error;
    }
    if (error instanceof ConfigError) {
      throw new MongodbConfigError(error.message, {
        cause: error,
        ...(error.issues !== undefined ? {issues: error.issues} : {}),
      });
    }
    throw error;
  }
}

const MongodbPortNumberSchema = z.number().int().min(1).max(65535);

const MongodbInlinePortStringSchema = z
  .string()
  .regex(/^\d+$/u, {
    message:
      'Invalid MongoDB host port: expected an integer between 1 and 65535.',
  })
  .transform(raw => Number(raw))
  .pipe(
    MongodbPortNumberSchema.refine(() => true, {
      message:
        'Invalid MongoDB host port: expected an integer between 1 and 65535.',
    }),
  );

const MongodbUriParsedSchema = z
  .string()
  .trim()
  .min(1, {
    message: 'MongoDB URI must be a non-empty connection string.',
  })
  .transform((trimmed, ctx) => {
    let remainder: string;
    if (trimmed.startsWith('mongodb://')) {
      remainder = trimmed.slice('mongodb://'.length);
    } else if (trimmed.startsWith('mongodb+srv://')) {
      remainder = trimmed.slice('mongodb+srv://'.length);
    } else {
      ctx.addIssue({
        code: 'custom',
        message:
          'Invalid MongoDB URI: expected scheme "mongodb://" or "mongodb+srv://".',
      });
      return z.NEVER;
    }

    const queryIndex = remainder.search(/[?#]/u);
    const authorityAndPath =
      queryIndex === -1 ? remainder : remainder.slice(0, queryIndex);

    const slashIndex = authorityAndPath.indexOf('/');
    const authority =
      slashIndex === -1
        ? authorityAndPath
        : authorityAndPath.slice(0, slashIndex);

    if (authority.trim() === '') {
      ctx.addIssue({
        code: 'custom',
        message: 'Invalid MongoDB URI: missing host authority component.',
      });
      return z.NEVER;
    }

    if (slashIndex === -1) {
      return {uri: trimmed, databaseName: undefined};
    }

    const rawDbSegment = authorityAndPath.slice(slashIndex + 1);
    if (rawDbSegment === '') {
      return {uri: trimmed, databaseName: undefined};
    }
    if (rawDbSegment.includes('/')) {
      ctx.addIssue({
        code: 'custom',
        message:
          'Invalid MongoDB URI: database path segment must not contain unencoded "/" characters.',
      });
      return z.NEVER;
    }

    try {
      const decoded = decodeURIComponent(rawDbSegment).trim();
      return {
        uri: trimmed,
        databaseName: decoded === '' ? undefined : decoded,
      };
    } catch {
      ctx.addIssue({
        code: 'custom',
        message:
          'Invalid MongoDB URI: malformed percent-encoding in database path segment.',
      });
      return z.NEVER;
    }
  });

/**
 * Validates a MongoDB connection URI (`mongodb://` or `mongodb+srv://`) via Zod
 * and extracts its decoded database pathname when present.
 */
export function extractDatabaseNameFromMongodbUri(
  uri: string,
): string | undefined {
  return parseWithMongodbConfigError(MongodbUriParsedSchema, uri).databaseName;
}

/**
 * Shared validator resolving and validating `databaseName` from an explicit `databaseName` override
 * or a `mongodb://` / `mongodb+srv://` URI path segment.
 */
export function resolveValidatedMongodbDatabaseName(params: {
  readonly uri: string;
  readonly databaseName?: string;
  readonly missingMessage: string;
}): string {
  const parsedUri = parseWithMongodbConfigError(
    MongodbUriParsedSchema,
    params.uri,
  );
  const candidate = params.databaseName ?? parsedUri.databaseName;
  if (candidate === undefined || candidate.trim() === '') {
    throw new MongodbConfigError(params.missingMessage);
  }
  return parseWithMongodbConfigError(MongodbDatabaseNameSchema, candidate);
}

function createHostEndpointSchema(defaultPort: number): z.ZodType<string> {
  return z
    .string()
    .trim()
    .min(1, {
      message: 'Invalid MongoDB host entry: host segment must not be empty.',
    })
    .refine(entry => !/[\s/?#@]/u.test(entry), {
      message:
        'Invalid MongoDB host entry: must not contain whitespace, "/", "?", "#", or "@".',
    })
    .transform((entry, ctx) => {
      if (entry.startsWith('[')) {
        const closeBracketIndex = entry.indexOf(']');
        if (closeBracketIndex <= 1) {
          ctx.addIssue({
            code: 'custom',
            message: `Invalid IPv6 MongoDB host entry "${entry}".`,
          });
          return z.NEVER;
        }
        const ipv6Host = entry.slice(0, closeBracketIndex + 1);
        const tail = entry.slice(closeBracketIndex + 1);
        if (tail === '') {
          return `${ipv6Host}:${defaultPort}`;
        }
        if (!tail.startsWith(':')) {
          ctx.addIssue({
            code: 'custom',
            message: `Invalid IPv6 MongoDB host entry "${entry}".`,
          });
          return z.NEVER;
        }
        const portResult = MongodbInlinePortStringSchema.safeParse(
          tail.slice(1),
        );
        if (!portResult.success) {
          ctx.addIssue({
            code: 'custom',
            message: `Invalid MongoDB host port "${tail.slice(1)}": expected an integer between 1 and 65535.`,
          });
          return z.NEVER;
        }
        return `${ipv6Host}:${portResult.data}`;
      }

      const firstColon = entry.indexOf(':');
      const lastColon = entry.lastIndexOf(':');
      if (firstColon !== -1 && firstColon !== lastColon) {
        return `[${entry}]:${defaultPort}`;
      }

      if (firstColon !== -1) {
        const hostPart = entry.slice(0, firstColon);
        const portPart = entry.slice(firstColon + 1);
        if (hostPart === '') {
          ctx.addIssue({
            code: 'custom',
            message: `Invalid MongoDB host entry "${entry}": missing hostname before port.`,
          });
          return z.NEVER;
        }
        const portResult = MongodbInlinePortStringSchema.safeParse(portPart);
        if (!portResult.success) {
          ctx.addIssue({
            code: 'custom',
            message: `Invalid MongoDB host port "${portPart}": expected an integer between 1 and 65535.`,
          });
          return z.NEVER;
        }
        return `${hostPart}:${portResult.data}`;
      }

      return `${entry}:${defaultPort}`;
    });
}

function createMongodbConfigSchema(
  prefixLabel: string,
  programmaticClientOptions: MongoClientOptions | undefined,
): z.ZodType<ResolvedMongodbEnv> {
  return z
    .object({
      uri: z.string().optional(),
      host: z.string().optional(),
      hosts: z.string().optional(),
      port: MongodbPortNumberSchema.optional(),
      database: z.string().optional(),
      username: z.string().optional(),
      password: z.string().optional(),
      authSource: z.string().optional(),
      replicaSet: z.string().optional(),
      directConnection: z.boolean().optional(),
      tls: z.boolean().optional(),
      tlsCAFile: z.string().optional(),
      tlsCertificateKeyFile: z.string().optional(),
      appName: z.string().optional(),
      maxPoolSize: z.number().int().min(1).optional(),
      minPoolSize: z.number().int().min(0).optional(),
      connectTimeoutMS: z.number().int().min(0).optional(),
      serverSelectionTimeoutMS: z.number().int().min(0).optional(),
    })
    .transform((raw, ctx): ResolvedMongodbEnv => {
      if ((raw.username !== undefined) !== (raw.password !== undefined)) {
        ctx.addIssue({
          code: 'custom',
          message: `Incomplete MongoDB authentication configuration for prefix "${prefixLabel}": USERNAME and PASSWORD must both be provided together.`,
        });
        return z.NEVER;
      }

      if (
        raw.maxPoolSize !== undefined &&
        raw.minPoolSize !== undefined &&
        raw.minPoolSize > raw.maxPoolSize
      ) {
        ctx.addIssue({
          code: 'custom',
          message: `Invalid MongoDB pool configuration: ${prefixLabel}_MIN_POOL_SIZE (${raw.minPoolSize}) must not exceed ${prefixLabel}_MAX_POOL_SIZE (${raw.maxPoolSize}).`,
        });
        return z.NEVER;
      }

      let mode: MongodbEnvMode;
      let resolvedUri: string;
      let databaseName: string;

      if (raw.uri !== undefined) {
        mode = 'uri';
        const uriResult = MongodbUriParsedSchema.safeParse(raw.uri);
        if (!uriResult.success) {
          for (const issue of uriResult.error.issues) {
            ctx.addIssue({code: 'custom', message: issue.message});
          }
          return z.NEVER;
        }
        const candidateDb = raw.database ?? uriResult.data.databaseName;
        if (candidateDb === undefined) {
          ctx.addIssue({
            code: 'custom',
            message: `Missing MongoDB database name: specify ${prefixLabel}_DATABASE (or secretsDir/database) when ${prefixLabel}_URI does not include a database path.`,
          });
          return z.NEVER;
        }
        const dbResult = MongodbDatabaseNameSchema.safeParse(candidateDb);
        if (!dbResult.success) {
          ctx.addIssue({
            code: 'custom',
            message:
              dbResult.error.issues[0]?.message ??
              'Invalid MongoDB database name.',
          });
          return z.NEVER;
        }
        resolvedUri = raw.uri;
        databaseName = dbResult.data;
      } else {
        mode = 'discrete';
        if (raw.host !== undefined && raw.hosts !== undefined) {
          ctx.addIssue({
            code: 'custom',
            message: `Conflicting MongoDB host configuration: specify either ${prefixLabel}_HOST or ${prefixLabel}_HOSTS, not both.`,
          });
          return z.NEVER;
        }
        if (raw.host === undefined && raw.hosts === undefined) {
          ctx.addIssue({
            code: 'custom',
            message: `Missing MongoDB connection endpoint: set ${prefixLabel}_URI, ${prefixLabel}_HOST, or ${prefixLabel}_HOSTS (or corresponding *_FILE / secretsDir entries).`,
          });
          return z.NEVER;
        }
        if (raw.database === undefined) {
          ctx.addIssue({
            code: 'custom',
            message: `Missing MongoDB database name: set ${prefixLabel}_DATABASE (or ${prefixLabel}_DATABASE_FILE / secretsDir/database).`,
          });
          return z.NEVER;
        }

        const hostEndpointSchema = createHostEndpointSchema(
          raw.port ?? DEFAULT_MONGODB_PORT,
        );
        const rawEntries =
          raw.hosts !== undefined ? raw.hosts.split(',') : [raw.host ?? ''];
        const hostEntries: string[] = [];
        for (const rawEntry of rawEntries) {
          const hostResult = hostEndpointSchema.safeParse(rawEntry);
          if (!hostResult.success) {
            ctx.addIssue({
              code: 'custom',
              message:
                hostResult.error.issues[0]?.message ??
                'Invalid MongoDB host entry.',
            });
            return z.NEVER;
          }
          hostEntries.push(hostResult.data);
        }

        const dbResult = MongodbDatabaseNameSchema.safeParse(raw.database);
        if (!dbResult.success) {
          ctx.addIssue({
            code: 'custom',
            message:
              dbResult.error.issues[0]?.message ??
              'Invalid MongoDB database name.',
          });
          return z.NEVER;
        }

        databaseName = dbResult.data;
        resolvedUri = `mongodb://${hostEntries.join(',')}/${encodeURIComponent(databaseName)}`;
      }

      const derivedClientOptions: MongoClientOptions = {
        ...(raw.username !== undefined && raw.password !== undefined
          ? {auth: {username: raw.username, password: raw.password}}
          : {}),
        ...(raw.authSource !== undefined ? {authSource: raw.authSource} : {}),
        ...(raw.replicaSet !== undefined ? {replicaSet: raw.replicaSet} : {}),
        ...(raw.directConnection !== undefined
          ? {directConnection: raw.directConnection}
          : {}),
        ...(raw.tls !== undefined ? {tls: raw.tls} : {}),
        ...(raw.tlsCAFile !== undefined ? {tlsCAFile: raw.tlsCAFile} : {}),
        ...(raw.tlsCertificateKeyFile !== undefined
          ? {tlsCertificateKeyFile: raw.tlsCertificateKeyFile}
          : {}),
        ...(raw.appName !== undefined ? {appName: raw.appName} : {}),
        ...(raw.maxPoolSize !== undefined
          ? {maxPoolSize: raw.maxPoolSize}
          : {}),
        ...(raw.minPoolSize !== undefined
          ? {minPoolSize: raw.minPoolSize}
          : {}),
        ...(raw.connectTimeoutMS !== undefined
          ? {connectTimeoutMS: raw.connectTimeoutMS}
          : {}),
        ...(raw.serverSelectionTimeoutMS !== undefined
          ? {serverSelectionTimeoutMS: raw.serverSelectionTimeoutMS}
          : {}),
      };

      return Object.freeze({
        mode,
        uri: resolvedUri,
        databaseName,
        clientOptions: {
          ...derivedClientOptions,
          ...(programmaticClientOptions ?? {}),
        },
      });
    });
}

/**
 * Resolves a complete, Zod-validated MongoDB connection configuration (`uri`, `databaseName`, and `clientOptions`)
 * from a `@stardustsorcery/nestjs-lib-common` {@link ConfigReader} (`ConfigService`), automatically
 * leveraging `ConfigService`'s default kebab-case `secretFileName` convention, in-memory secret file caching,
 * and `env` test overrides.
 */
export function resolveMongodbConfig(
  config: ConfigReader,
  options: ResolveMongodbEnvOptions = {},
): ResolvedMongodbEnv {
  return wrapConfigError(() => {
    const rawPrefix = options.prefix ?? DEFAULT_MONGODB_ENV_PREFIX;
    const prefixLabel =
      rawPrefix.trim().replace(/_+$/u, '') || DEFAULT_MONGODB_ENV_PREFIX;

    const sharedLookup: ConfigValueLookupOptions = {
      prefix: rawPrefix,
      ...(options.secretsDir !== undefined
        ? {secretsDir: options.secretsDir}
        : {}),
    };

    const rawValues = {
      uri: config.getString('URI', sharedLookup),
      host: config.getString('HOST', sharedLookup),
      hosts: config.getString('HOSTS', sharedLookup),
      port: config.getInt('PORT', {...sharedLookup, min: 1, max: 65535}),
      database: config.getString('DATABASE', sharedLookup),
      username: config.getString('USERNAME', sharedLookup),
      password: config.getSecret('PASSWORD', sharedLookup),
      authSource: config.getString('AUTH_SOURCE', sharedLookup),
      replicaSet: config.getString('REPLICA_SET', sharedLookup),
      directConnection: config.getBoolean('DIRECT_CONNECTION', sharedLookup),
      tls: config.getBoolean('TLS', sharedLookup),
      tlsCAFile: config.getString('TLS_CA_FILE', sharedLookup),
      tlsCertificateKeyFile: config.getString(
        'TLS_CERT_KEY_FILE',
        sharedLookup,
      ),
      appName: config.getString('APP_NAME', sharedLookup),
      maxPoolSize: config.getInt('MAX_POOL_SIZE', {...sharedLookup, min: 1}),
      minPoolSize: config.getInt('MIN_POOL_SIZE', {...sharedLookup, min: 0}),
      connectTimeoutMS: config.getInt('CONNECT_TIMEOUT_MS', {
        ...sharedLookup,
        min: 0,
      }),
      serverSelectionTimeoutMS: config.getInt('SERVER_SELECTION_TIMEOUT_MS', {
        ...sharedLookup,
        min: 0,
      }),
    };

    return parseWithMongodbConfigError(
      createMongodbConfigSchema(prefixLabel, options.clientOptions),
      rawValues,
    );
  });
}
