import {
  ACTIVE_LOG_LEVELS,
  LOG_LEVELS,
  type ActiveLogLevel,
  type LogLevel,
} from './types.js';

/**
 * OpenTelemetry Logs Data Model `SeverityNumber` mapping (`DEBUG=5`, `INFO=9`, `WARN=13`, `ERROR=17`).
 */
export const OTEL_SEVERITY_NUMBER = Object.freeze({
  debug: 5,
  info: 9,
  warn: 13,
  error: 17,
} as const);

/**
 * OpenTelemetry Logs Data Model `SeverityText` mapping.
 */
export const OTEL_SEVERITY_TEXT = Object.freeze({
  debug: 'DEBUG',
  info: 'INFO',
  warn: 'WARN',
  error: 'ERROR',
} as const);

const LOG_LEVEL_RANK: Readonly<Record<LogLevel, number>> = Object.freeze({
  ...OTEL_SEVERITY_NUMBER,
  silent: 99,
});

const ACTIVE_LOG_LEVEL_SET: ReadonlySet<string> = new Set(ACTIVE_LOG_LEVELS);
const LOG_LEVEL_SET: ReadonlySet<string> = new Set(LOG_LEVELS);

/**
 * Type guard checking whether `value` is an emittable {@link ActiveLogLevel}.
 */
export function isActiveLogLevel(value: unknown): value is ActiveLogLevel {
  return typeof value === 'string' && ACTIVE_LOG_LEVEL_SET.has(value);
}

/**
 * Type guard checking whether `value` is a valid {@link LogLevel} (including `'silent'`).
 */
export function isLogLevel(value: unknown): value is LogLevel {
  return typeof value === 'string' && LOG_LEVEL_SET.has(value);
}

/**
 * Asserts that `level` is a valid {@link LogLevel}, throwing {@link RangeError} otherwise.
 */
export function assertValidLogLevel(level: unknown): asserts level is LogLevel {
  if (!isLogLevel(level)) {
    throw new RangeError(
      `Invalid log level "${String(level)}": expected one of ${LOG_LEVELS.join(', ')}.`,
    );
  }
}

/**
 * Checks whether a log record of severity `candidate` should be emitted under `threshold`.
 */
export function isLogLevelEnabled(
  candidate: ActiveLogLevel,
  threshold: LogLevel,
): boolean {
  if (!isActiveLogLevel(candidate)) {
    throw new RangeError(
      `Invalid active log level "${String(candidate)}": expected one of ${ACTIVE_LOG_LEVELS.join(', ')}.`,
    );
  }
  assertValidLogLevel(threshold);
  return LOG_LEVEL_RANK[candidate] >= LOG_LEVEL_RANK[threshold];
}
