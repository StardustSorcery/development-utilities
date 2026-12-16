import {
  LOG_LEVELS,
  createLogger,
  isLogLevel,
  type CreateLoggerOptions,
  type LogLevel,
  type LogPreset,
  type Logger,
} from '@stardustsorcery/lib-common';

/**
 * Structural map matching Vite's `import.meta.env` (`ImportMetaEnv`) without requiring
 * `vite/client` ambient types in library consumers or mutating global state in tests.
 */
export interface ViteEnvLike {
  readonly DEV?: boolean | undefined;
  readonly PROD?: boolean | undefined;
  readonly MODE?: string | undefined;
  readonly VITE_LOG_LEVEL?: string | undefined;
}

/**
 * Browser / Vite frontend log preset.
 */
export type WebLogPreset = Extract<LogPreset, 'web'>;

/**
 * Resolved `{level, preset}` configuration derived from Vite environment variables.
 */
export interface ResolvedViteLoggerEnv {
  readonly level: LogLevel;
  readonly preset: WebLogPreset;
}

/**
 * Configuration options for {@link createWebLogger}.
 */
export interface WebLoggerOptions extends CreateLoggerOptions {
  /**
   * Optional pre-built `@stardustsorcery/lib-common` {@link Logger} instance.
   * When provided, `createWebLogger` returns this instance directly without calling `createLogger(...)`.
   */
  readonly logger?: Logger;
  /**
   * Vite `import.meta.env`-compatible object used to resolve default `level`
   * (`VITE_LOG_LEVEL`, or `'debug'` in dev/test vs fail-safe `'warn'` in production)
   * whenever `options.logger` and `options.level` are omitted.
   */
  readonly env?: ViteEnvLike;
}

/**
 * Resolves and validates a {@link LogLevel} from a Vite `import.meta.env`-compatible object.
 *
 * - Non-empty `VITE_LOG_LEVEL` (case-insensitive, trimmed) takes precedence; invalid values throw {@link RangeError}.
 * - Otherwise resolves `'warn'` when `PROD === true` or `DEV === false`, `'debug'` when `DEV === true`
 *   or `MODE` is `'development'` / `'test'`, and fail-safe `'warn'` for all other environments.
 */
export function resolveLogLevelFromViteEnv(env?: ViteEnvLike): LogLevel {
  const rawLogLevel: unknown = env?.VITE_LOG_LEVEL;
  if (rawLogLevel !== undefined) {
    if (typeof rawLogLevel !== 'string') {
      throw new RangeError(
        `Invalid VITE_LOG_LEVEL (received ${typeof rawLogLevel}): expected one of ${LOG_LEVELS.join(', ')}.`,
      );
    }
    const normalized = rawLogLevel.trim().toLowerCase();
    if (normalized !== '') {
      if (!isLogLevel(normalized)) {
        throw new RangeError(
          `Invalid VITE_LOG_LEVEL "${rawLogLevel}": expected one of ${LOG_LEVELS.join(', ')}.`,
        );
      }
      return normalized;
    }
  }

  if (env?.PROD === true) {
    return 'warn';
  }
  if (env?.DEV === true) {
    return 'debug';
  }
  if (env?.DEV === false) {
    return 'warn';
  }

  const normalizedMode = env?.MODE?.trim().toLowerCase();
  if (normalizedMode === 'development' || normalizedMode === 'test') {
    return 'debug';
  }
  return 'warn';
}

/**
 * Resolves default `{level, preset: 'web'}` from a Vite `import.meta.env`-compatible object.
 */
export function resolveViteLoggerEnv(env?: ViteEnvLike): ResolvedViteLoggerEnv {
  return Object.freeze({
    level: resolveLogLevelFromViteEnv(env),
    preset: 'web',
  });
}

/**
 * Creates a `@stardustsorcery/lib-common` {@link Logger} defaulting `preset` to `'web'`
 * and resolving omitted `level` from `options.env` (`import.meta.env`) when passed.
 */
export function createWebLogger(options?: WebLoggerOptions): Logger {
  if (options?.logger !== undefined) {
    return options.logger;
  }

  const {logger: _logger, env, ...loggerOptions} = options ?? {};
  const level =
    loggerOptions.level ??
    (env !== undefined ? resolveLogLevelFromViteEnv(env) : undefined);
  const preset = loggerOptions.preset ?? 'web';

  return createLogger({
    ...loggerOptions,
    ...(level !== undefined ? {level} : {}),
    preset,
  });
}
