import {normalizeLogAttributes} from '../serialize.js';
import {
  dispatchToConsole,
  resolveConsoleTarget,
  type ConsoleLike,
  type LogRecord,
  type LogSink,
} from '../types.js';

export interface WebConsoleSinkOptions {
  /** Target console; defaults to `globalThis.console`. */
  readonly console?: ConsoleLike;
}

/**
 * Formats a {@link LogRecord} into native Browser DevTools `console` arguments:
 * - `[message]` when `attributes`, `traceId`, `spanId`, and `error` are all empty.
 * - `[message, frozenPayload]` otherwise, preserving interactive DevTools object tree inspection.
 */
export function formatWebConsoleArgs(
  record: LogRecord,
): readonly [string] | readonly [string, Readonly<Record<string, unknown>>] {
  const normalizedAttrs = normalizeLogAttributes(record.attributes);
  const payload: Record<string, unknown> = {
    ...normalizedAttrs,
    ...(record.traceId !== undefined ? {traceId: record.traceId} : {}),
    ...(record.spanId !== undefined ? {spanId: record.spanId} : {}),
    ...(record.error !== undefined ? {error: record.error} : {}),
  };

  if (Object.keys(payload).length === 0) {
    return Object.freeze([record.message] as const);
  }

  return Object.freeze([record.message, Object.freeze(payload)] as const);
}

/**
 * Creates a browser-safe Web frontend `console` {@link LogSink} preserving DevTools structured inspection.
 */
export function createWebConsoleSink(options?: WebConsoleSinkOptions): LogSink {
  return record => {
    dispatchToConsole(
      resolveConsoleTarget(options),
      record.level,
      formatWebConsoleArgs(record),
    );
  };
}
