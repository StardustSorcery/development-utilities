import {
  LOG_LEVELS,
  isLogLevel,
  type LogLevel,
  type LogPreset,
} from '@stardustsorcery/lib-common';

/**
 * Structural map matching Node.js `process.env` without mutating global environment state in tests.
 */
export type ProcessEnvLike = Readonly<Record<string, string | undefined>>;

/**
 * Server-side / CLI log presets applicable to Node.js & NestJS runtimes.
 */
export type NodeLogPreset = Extract<LogPreset, 'local' | 'server'>;

/**
 * Resolved `{level, preset}` configuration derived from Node.js environment variables.
 */
export interface ResolvedNodeLoggerEnv {
  readonly level: LogLevel;
  readonly preset: NodeLogPreset;
}

/**
 * Resolves a Node.js log preset from `NODE_ENV`.
 *
 * - `'development'` and `'test'` (case-insensitive, trimmed) resolve to `'local'` (human-readable console).
 * - All other values (`'production'`, `'staging'`, `undefined`, `''`, etc.) resolve to fail-safe `'server'`
 *   (single-line OpenTelemetry Logs Data Model NDJSON).
 */
export function resolvePresetFromNodeEnv(nodeEnv?: string): NodeLogPreset {
  const normalized = nodeEnv?.trim().toLowerCase();
  if (normalized === 'development' || normalized === 'test') {
    return 'local';
  }
  return 'server';
}

/**
 * Resolves and validates a {@link LogLevel} from `LOG_LEVEL` (case-insensitive, trimmed).
 *
 * - Returns `fallback` (default `'info'`) when `rawLogLevel` is `undefined` or whitespace-only.
 * - Throws {@link RangeError} when `rawLogLevel` is non-empty and not one of {@link LOG_LEVELS}.
 */
export function resolveLogLevelFromEnv(
  rawLogLevel?: string,
  fallback: LogLevel = 'info',
): LogLevel {
  if (!isLogLevel(fallback)) {
    throw new RangeError(
      `Invalid fallback log level "${String(fallback)}": expected one of ${LOG_LEVELS.join(', ')}.`,
    );
  }
  if (rawLogLevel === undefined) {
    return fallback;
  }
  const normalized = rawLogLevel.trim().toLowerCase();
  if (normalized === '') {
    return fallback;
  }
  if (!isLogLevel(normalized)) {
    throw new RangeError(
      `Invalid LOG_LEVEL "${rawLogLevel}": expected one of ${LOG_LEVELS.join(', ')}.`,
    );
  }
  return normalized;
}

/**
 * Resolves default `{level, preset}` from a Node.js `process.env`-compatible object.
 */
export function resolveNodeLoggerEnv(
  env: ProcessEnvLike = process.env,
): ResolvedNodeLoggerEnv {
  return Object.freeze({
    level: resolveLogLevelFromEnv(env.LOG_LEVEL),
    preset: resolvePresetFromNodeEnv(env.NODE_ENV),
  });
}
