import * as fs from 'node:fs';
import * as path from 'node:path';
import type {ProcessEnvLike} from '../logging/env.js';
import {ConfigError} from './config.error.js';

/**
 * Whitespace trimming behavior applied when resolving configuration or secret values:
 * - `'trim'`: trims leading and trailing whitespace via `.trim()`.
 * - `'trailing-newline'`: strips only a trailing `\r?\n` while preserving intentional
 *   leading/trailing spaces (recommended for passwords and secrets).
 * - `'none'`: preserves raw content as-is.
 */
export type SecretFileTrimMode = 'trim' | 'trailing-newline' | 'none';

/**
 * Options for {@link resolveEnvOrFileValue}.
 */
export interface ResolveEnvOrFileValueOptions {
  /**
   * Environment map to inspect.
   *
   * @default process.env
   */
  readonly env?: ProcessEnvLike;
  /**
   * Optional environment variable prefix (e.g. `'MONGODB'` or `'ACTIVITY_STORE_MONGODB'`).
   * When omitted, looks up unprefixed `<KEY>`, `<KEY>_FILE`, and `SECRETS_DIR`.
   */
  readonly prefix?: string;
  /**
   * Optional mounted Kubernetes Secret directory path override (takes precedence over `<PREFIX>_SECRETS_DIR` / `SECRETS_DIR`).
   */
  readonly secretsDir?: string;
  /**
   * Optional default mounted Kubernetes Secret directory path used only when neither `secretsDir`
   * nor `<PREFIX>_SECRETS_DIR` / `SECRETS_DIR` is set.
   */
  readonly defaultSecretsDir?: string;
  /**
   * Filename to look up inside `secretsDir` (e.g. `'password'`, `'auth-source'`).
   * Defaults to kebab-case of `key` (e.g. `'AUTH_SOURCE'` -> `'auth-source'`), or `false` to skip `secretsDir`.
   */
  readonly secretFileName?: string | false;
  /**
   * Whitespace trimming behavior.
   *
   * @default 'trim'
   */
  readonly trimMode?: SecretFileTrimMode;
  /**
   * Optional in-memory cache mapping resolved file paths to raw UTF-8 file contents
   * so mounted secret files are read from `node:fs` at most once.
   */
  readonly fileCache?: Map<string, string>;
}

function isErrnoWithCode(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === code
  );
}

/**
 * Validates and normalizes an environment variable prefix (stripping trailing `_`).
 */
export function normalizeConfigPrefix(
  rawPrefix: string,
  label: string,
): string {
  const trimmed = rawPrefix.trim().replace(/_+$/u, '');
  if (trimmed === '' || !/^[A-Za-z][A-Za-z0-9_]*$/u.test(trimmed)) {
    throw new ConfigError(
      `Invalid environment ${label} "${rawPrefix}": expected a non-empty alphanumeric/underscore identifier.`,
    );
  }
  return trimmed;
}

/**
 * Validates and normalizes an environment variable key (stripping leading/trailing `_`).
 */
export function normalizeConfigKey(rawKey: string): string {
  const trimmed = rawKey.trim().replace(/^_+|_+$/gu, '');
  if (trimmed === '' || !/^[A-Za-z][A-Za-z0-9_]*$/u.test(trimmed)) {
    throw new ConfigError(
      `Invalid environment key "${rawKey}": expected a non-empty alphanumeric/underscore key.`,
    );
  }
  return trimmed;
}

/**
 * Formats `<PREFIX>_<KEY>` when `prefix` is defined, or `<KEY>` otherwise.
 */
export function formatQualifiedConfigKey(
  prefix: string | undefined,
  key: string,
): string {
  return prefix !== undefined ? `${prefix}_${key}` : key;
}

function toDefaultSecretFileName(normalizedKey: string): string {
  return normalizedKey.toLowerCase().replaceAll('_', '-');
}

function applyTrimMode(rawValue: string, trimMode: SecretFileTrimMode): string {
  if (trimMode === 'trim') {
    return rawValue.trim();
  }
  if (trimMode === 'trailing-newline') {
    return rawValue.replace(/\r?\n$/u, '');
  }
  return rawValue;
}

function nonEmptyTrimmed(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  return trimmed !== undefined && trimmed !== '' ? trimmed : undefined;
}

function readCachedSecretFile(params: {
  readonly filePath: string;
  readonly sourceLabel: string;
  readonly trimMode: SecretFileTrimMode;
  readonly fileCache: Map<string, string> | undefined;
  readonly beforeUncachedRead?: () => boolean;
}): string | undefined {
  const cacheKey = path.resolve(params.filePath);
  let rawContent = params.fileCache?.get(cacheKey);

  if (rawContent === undefined) {
    if (
      params.beforeUncachedRead !== undefined &&
      !params.beforeUncachedRead()
    ) {
      return undefined;
    }

    try {
      rawContent = fs.readFileSync(params.filePath, 'utf8');
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new ConfigError(
        `Failed to read secret file "${params.filePath}" (${params.sourceLabel}): ${detail}`,
        {cause: error},
      );
    }
    params.fileCache?.set(cacheKey, rawContent);
  }

  return applyTrimMode(rawContent, params.trimMode);
}

function readExplicitSecretFile(
  filePath: string,
  fileVarName: string,
  trimMode: SecretFileTrimMode,
  fileCache: Map<string, string> | undefined,
): string {
  const normalized = readCachedSecretFile({
    filePath,
    sourceLabel: `specified by ${fileVarName}`,
    trimMode,
    fileCache,
  });

  if (normalized === undefined || normalized === '') {
    throw new ConfigError(
      `Secret file "${filePath}" specified by ${fileVarName} is empty.`,
    );
  }
  return normalized;
}

function assertSecretsDirExists(secretsDir: string, sourceLabel: string): void {
  let stats: fs.Stats;
  try {
    stats = fs.statSync(secretsDir);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ConfigError(
      `Secrets directory "${secretsDir}" (${sourceLabel}) cannot be accessed: ${detail}`,
      {cause: error},
    );
  }

  if (!stats.isDirectory()) {
    throw new ConfigError(
      `Secrets path "${secretsDir}" (${sourceLabel}) is not a directory.`,
    );
  }
}

function readMountedSecretDirFile(
  secretsDir: string,
  secretsDirLabel: string,
  fileName: string,
  trimMode: SecretFileTrimMode,
  fileCache: Map<string, string> | undefined,
): string | undefined {
  const candidatePath = path.join(secretsDir, fileName);
  const normalized = readCachedSecretFile({
    filePath: candidatePath,
    sourceLabel: `mounted in ${secretsDirLabel}`,
    trimMode,
    fileCache,
    beforeUncachedRead: (): boolean => {
      assertSecretsDirExists(secretsDir, secretsDirLabel);

      let stats: fs.Stats;
      try {
        stats = fs.statSync(candidatePath);
      } catch (error) {
        if (isErrnoWithCode(error, 'ENOENT')) {
          return false;
        }
        const detail = error instanceof Error ? error.message : String(error);
        throw new ConfigError(
          `Failed to inspect secret file "${candidatePath}": ${detail}`,
          {cause: error},
        );
      }

      if (!stats.isFile()) {
        throw new ConfigError(
          `Mounted secret entry "${candidatePath}" is not a regular file.`,
        );
      }
      return true;
    },
  });

  return normalized === undefined || normalized === '' ? undefined : normalized;
}

function resolveScopeSecretsDir(params: {
  readonly env: ProcessEnvLike;
  readonly prefix: string | undefined;
  readonly explicitSecretsDir: string | undefined;
  readonly defaultSecretsDir: string | undefined;
}): {readonly dir: string; readonly label: string} | undefined {
  if (params.explicitSecretsDir !== undefined) {
    return {dir: params.explicitSecretsDir, label: 'secretsDir option'};
  }

  const secretsDirEnvName = formatQualifiedConfigKey(
    params.prefix,
    'SECRETS_DIR',
  );
  const envSecretsDir = nonEmptyTrimmed(params.env[secretsDirEnvName]);
  if (envSecretsDir !== undefined) {
    return {dir: envSecretsDir, label: secretsDirEnvName};
  }

  if (params.defaultSecretsDir !== undefined) {
    return {dir: params.defaultSecretsDir, label: 'defaultSecretsDir option'};
  }

  return undefined;
}

function resolveFromSingleScope(params: {
  readonly env: ProcessEnvLike;
  readonly prefix: string | undefined;
  readonly key: string;
  readonly trimMode: SecretFileTrimMode;
  readonly secretFileName: string | false;
  readonly explicitSecretsDir: string | undefined;
  readonly defaultSecretsDir: string | undefined;
  readonly fileCache: Map<string, string> | undefined;
}): string | undefined {
  const envVarName = formatQualifiedConfigKey(params.prefix, params.key);
  const fileVarName = `${envVarName}_FILE`;

  const rawDirectValue = params.env[envVarName];
  const directValue =
    rawDirectValue !== undefined
      ? applyTrimMode(rawDirectValue, params.trimMode)
      : undefined;
  const hasDirectValue = directValue !== undefined && directValue !== '';

  const filePath = nonEmptyTrimmed(params.env[fileVarName]);
  const hasFilePath = filePath !== undefined;

  if (hasDirectValue && hasFilePath) {
    throw new ConfigError(
      `Conflicting configuration: both ${envVarName} and ${fileVarName} are set. Specify only one.`,
    );
  }

  if (hasDirectValue) {
    return directValue;
  }

  if (hasFilePath) {
    return readExplicitSecretFile(
      filePath,
      fileVarName,
      params.trimMode,
      params.fileCache,
    );
  }

  if (params.secretFileName === false) {
    return undefined;
  }

  const resolvedSecretsDir = resolveScopeSecretsDir({
    env: params.env,
    prefix: params.prefix,
    explicitSecretsDir: params.explicitSecretsDir,
    defaultSecretsDir: params.defaultSecretsDir,
  });

  if (resolvedSecretsDir === undefined) {
    return undefined;
  }

  return readMountedSecretDirFile(
    resolvedSecretsDir.dir,
    resolvedSecretsDir.label,
    params.secretFileName,
    params.trimMode,
    params.fileCache,
  );
}

/**
 * Resolves a single configuration or secret value from:
 * 1. `<PREFIX>_<KEY>` (or `<KEY>` when `prefix` is omitted) environment variable,
 * 2. `<PREFIX>_<KEY>_FILE` (or `<KEY>_FILE`) file path environment variable (throws {@link ConfigError} if both are set or unreadable),
 * 3. `<secretsDir>/<secretFileName>` in a mounted Kubernetes `Secret` directory (via `options.secretsDir`, `<PREFIX>_SECRETS_DIR` / `SECRETS_DIR`, or `options.defaultSecretsDir`, supporting Kubernetes `..data` symlinked files).
 */
export function resolveEnvOrFileValue(
  key: string,
  options: ResolveEnvOrFileValueOptions = {},
): string | undefined {
  const env = options.env ?? process.env;
  const normalizedKey = normalizeConfigKey(key);
  const prefix =
    options.prefix !== undefined
      ? normalizeConfigPrefix(options.prefix, 'prefix')
      : undefined;
  const trimMode = options.trimMode ?? 'trim';
  const secretFileName =
    options.secretFileName === false
      ? false
      : (options.secretFileName?.trim() ??
        toDefaultSecretFileName(normalizedKey));

  if (secretFileName !== false && secretFileName === '') {
    throw new ConfigError(
      `secretFileName for key "${normalizedKey}" must not be an empty string.`,
    );
  }

  const explicitSecretsDir = nonEmptyTrimmed(options.secretsDir);
  const defaultSecretsDir = nonEmptyTrimmed(options.defaultSecretsDir);

  return resolveFromSingleScope({
    env,
    prefix,
    key: normalizedKey,
    trimMode,
    secretFileName,
    explicitSecretsDir,
    defaultSecretsDir,
    fileCache: options.fileCache,
  });
}
