import {Inject, Injectable, Optional} from '@nestjs/common';
import {extractValidationIssues} from '@stardustsorcery/lib-common';
import {z} from 'zod';
import type {ProcessEnvLike} from '../logging/env.js';
import {ConfigError} from './config.error.js';
import {
  formatQualifiedConfigKey,
  normalizeConfigKey,
  normalizeConfigPrefix,
  resolveEnvOrFileValue,
  type SecretFileTrimMode,
} from './resolve-env-or-file.js';

/**
 * Injection token for {@link ConfigOptions} in `ConfigModule`.
 */
export const CONFIG_MODULE_OPTIONS = Symbol.for(
  '@stardustsorcery/nestjs-lib-common/CONFIG_MODULE_OPTIONS',
);

/**
 * Per-key lookup options accepted by {@link ConfigReader} methods.
 */
export interface ConfigValueLookupOptions {
  /**
   * Environment variable prefix override for this lookup (overrides `ConfigOptions.prefix`).
   * Pass `undefined` explicitly (`{ prefix: undefined }`) to force an unprefixed lookup.
   */
  readonly prefix?: string;
  /**
   * Optional mounted Kubernetes Secret directory path override for this lookup.
   */
  readonly secretsDir?: string;
  /**
   * Custom filename inside `secretsDir` (defaults to kebab-case of `key`), or `false` to skip `secretsDir`.
   */
  readonly secretFileName?: string | false;
  /**
   * Whitespace trimming mode (`'trim'` default for scalars; `'trailing-newline'` default for `getSecret`).
   */
  readonly trimMode?: SecretFileTrimMode;
}

/**
 * Numeric lookup options extending {@link ConfigValueLookupOptions} with optional inclusive bounds.
 */
export interface ConfigNumberLookupOptions extends ConfigValueLookupOptions {
  /** Inclusive minimum allowed value. */
  readonly min?: number;
  /** Inclusive maximum allowed value. */
  readonly max?: number;
}

/**
 * Configuration options for {@link ConfigService} and `ConfigModule`.
 */
export interface ConfigOptions {
  /**
   * Environment map inspected by `ConfigService` (allows isolated testing without mutating `process.env`).
   *
   * @default process.env
   */
  readonly env?: ProcessEnvLike;
  /**
   * Optional default environment variable prefix applied when per-call `options.prefix` is omitted.
   */
  readonly prefix?: string;
  /**
   * Optional default mounted Kubernetes Secret directory path used when neither per-call `options.secretsDir`
   * nor `<PREFIX>_SECRETS_DIR` / `SECRETS_DIR` is set.
   */
  readonly secretsDir?: string;
  /**
   * Whether to cache secret file reads from `node:fs` in memory.
   *
   * @default true
   */
  readonly cacheFiles?: boolean;
}

/**
 * Structural DB-agnostic configuration reader contract implemented by {@link ConfigService}.
 */
export interface ConfigReader {
  getString(
    key: string,
    options?: ConfigValueLookupOptions,
  ): string | undefined;
  getRequiredString(key: string, options?: ConfigValueLookupOptions): string;
  getSecret(
    key: string,
    options?: ConfigValueLookupOptions,
  ): string | undefined;
  getRequiredSecret(key: string, options?: ConfigValueLookupOptions): string;
  getNumber(
    key: string,
    options?: ConfigNumberLookupOptions,
  ): number | undefined;
  getInt(key: string, options?: ConfigNumberLookupOptions): number | undefined;
  getBoolean(
    key: string,
    options?: ConfigValueLookupOptions,
  ): boolean | undefined;
  has(key: string, options?: ConfigValueLookupOptions): boolean;
  parse<TSchema extends z.ZodType>(
    schema: TSchema,
    input: unknown,
    label?: string,
  ): z.output<TSchema>;
}

const ConfigBooleanSchema = z
  .string()
  .trim()
  .pipe(
    z.stringbool({
      truthy: ['true', '1', 'yes'],
      falsy: ['false', '0', 'no'],
    }),
  );

function buildNumberSchema(
  options?: ConfigNumberLookupOptions,
): z.ZodType<number> {
  let numeric = z.number();
  if (options?.min !== undefined) {
    numeric = numeric.min(options.min);
  }
  if (options?.max !== undefined) {
    numeric = numeric.max(options.max);
  }
  return z
    .string()
    .trim()
    .regex(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/iu, {
      message: 'Expected a valid base-10 finite number',
    })
    .transform(raw => Number(raw))
    .pipe(numeric)
    .transform(value => (Object.is(value, -0) ? 0 : value));
}

function buildIntSchema(
  options?: ConfigNumberLookupOptions,
): z.ZodType<number> {
  let integer = z.number().int();
  if (options?.min !== undefined) {
    integer = integer.min(options.min);
  }
  if (options?.max !== undefined) {
    integer = integer.max(options.max);
  }
  return z
    .string()
    .trim()
    .regex(/^[+-]?\d+$/u, {
      message: 'Expected a valid base-10 safe integer',
    })
    .transform(raw => Number(raw))
    .pipe(integer)
    .transform(value => (Object.is(value, -0) ? 0 : value));
}

/**
 * Validates `input` against a Zod v4 schema `schema`, mapping any validation failure (`ZodError`)
 * into a non-exposable {@link ConfigError} carrying structured `ValidationIssue` entries and `cause`.
 */
export function parseConfig<TSchema extends z.ZodType>(
  schema: TSchema,
  input: unknown,
  label?: string,
): z.output<TSchema> {
  const result = schema.safeParse(input);
  if (result.success) {
    return result.data;
  }

  const issues = extractValidationIssues(result.error);
  const detail =
    issues !== undefined && issues.length > 0
      ? issues
          .map(issue =>
            issue.path !== undefined && issue.path !== ''
              ? `${issue.path}: ${issue.message}`
              : issue.message,
          )
          .join('; ')
      : result.error.message;
  const trimmedLabel = label?.trim();
  const prefix =
    trimmedLabel !== undefined && trimmedLabel !== ''
      ? `Invalid configuration for "${trimmedLabel}": `
      : 'Invalid configuration: ';

  throw new ConfigError(`${prefix}${detail}`, {
    cause: result.error,
    ...(issues !== undefined ? {issues} : {}),
  });
}

/**
 * Injectable DB-agnostic configuration service resolving Zod-validated typed values and secrets from
 * environment variables, `*_FILE` file paths, and mounted Kubernetes `SECRETS_DIR` volumes
 * with in-memory `node:fs` file caching.
 */
@Injectable()
export class ConfigService implements ConfigReader {
  private readonly env: ProcessEnvLike;
  private readonly defaultPrefix: string | undefined;
  private readonly defaultSecretsDir: string | undefined;
  private readonly cacheFiles: boolean;
  private readonly fileCache = new Map<string, string>();

  constructor(
    @Optional()
    @Inject(CONFIG_MODULE_OPTIONS)
    options: ConfigOptions = {},
  ) {
    this.env = options.env ?? process.env;
    this.defaultPrefix =
      options.prefix !== undefined
        ? normalizeConfigPrefix(options.prefix, 'prefix')
        : undefined;
    this.defaultSecretsDir =
      options.secretsDir !== undefined && options.secretsDir.trim() !== ''
        ? options.secretsDir.trim()
        : undefined;
    this.cacheFiles = options.cacheFiles ?? true;
  }

  getString(
    key: string,
    options?: ConfigValueLookupOptions,
  ): string | undefined {
    const effectivePrefix = this.resolveEffectivePrefix(options);

    return resolveEnvOrFileValue(key, {
      env: this.env,
      ...(effectivePrefix !== undefined ? {prefix: effectivePrefix} : {}),
      ...(options?.secretsDir !== undefined
        ? {secretsDir: options.secretsDir}
        : {}),
      ...(this.defaultSecretsDir !== undefined
        ? {defaultSecretsDir: this.defaultSecretsDir}
        : {}),
      ...(options?.secretFileName !== undefined
        ? {secretFileName: options.secretFileName}
        : {}),
      ...(options?.trimMode !== undefined ? {trimMode: options.trimMode} : {}),
      ...(this.cacheFiles ? {fileCache: this.fileCache} : {}),
    });
  }

  getRequiredString(key: string, options?: ConfigValueLookupOptions): string {
    const value = this.getString(key, options);
    if (value === undefined) {
      throw new ConfigError(
        `Missing required configuration value for "${this.describeKey(key, options)}".`,
      );
    }
    return value;
  }

  getSecret(
    key: string,
    options?: ConfigValueLookupOptions,
  ): string | undefined {
    return this.getString(key, {
      ...options,
      trimMode: options?.trimMode ?? 'trailing-newline',
    });
  }

  getRequiredSecret(key: string, options?: ConfigValueLookupOptions): string {
    const value = this.getSecret(key, options);
    if (value === undefined) {
      throw new ConfigError(
        `Missing required secret configuration value for "${this.describeKey(key, options)}".`,
      );
    }
    return value;
  }

  getNumber(
    key: string,
    options?: ConfigNumberLookupOptions,
  ): number | undefined {
    const raw = this.getString(key, options);
    if (raw === undefined) {
      return undefined;
    }
    return parseConfig(
      buildNumberSchema(options),
      raw,
      this.describeKey(key, options),
    );
  }

  getInt(key: string, options?: ConfigNumberLookupOptions): number | undefined {
    const raw = this.getString(key, options);
    if (raw === undefined) {
      return undefined;
    }
    return parseConfig(
      buildIntSchema(options),
      raw,
      this.describeKey(key, options),
    );
  }

  getBoolean(
    key: string,
    options?: ConfigValueLookupOptions,
  ): boolean | undefined {
    const raw = this.getString(key, options);
    if (raw === undefined) {
      return undefined;
    }
    return parseConfig(
      ConfigBooleanSchema,
      raw,
      this.describeKey(key, options),
    );
  }

  has(key: string, options?: ConfigValueLookupOptions): boolean {
    return this.getString(key, options) !== undefined;
  }

  parse<TSchema extends z.ZodType>(
    schema: TSchema,
    input: unknown,
    label?: string,
  ): z.output<TSchema> {
    return parseConfig(schema, input, label);
  }

  /**
   * Clears the in-memory `node:fs` secret file content cache.
   */
  clearCache(): void {
    this.fileCache.clear();
  }

  private resolveEffectivePrefix(
    options: ConfigValueLookupOptions | undefined,
  ): string | undefined {
    if (options !== undefined && 'prefix' in options) {
      return options.prefix !== undefined
        ? normalizeConfigPrefix(options.prefix, 'prefix')
        : undefined;
    }
    return this.defaultPrefix;
  }

  private describeKey(
    key: string,
    options: ConfigValueLookupOptions | undefined,
  ): string {
    const normalizedKey = normalizeConfigKey(key);
    const effectivePrefix = this.resolveEffectivePrefix(options);
    return formatQualifiedConfigKey(effectivePrefix, normalizedKey);
  }
}
