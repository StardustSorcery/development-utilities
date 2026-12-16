import type {ErrorCategory} from '../errors/error-category.js';

export const ACTIVE_LOG_LEVELS = Object.freeze([
  'debug',
  'info',
  'warn',
  'error',
] as const);
export const LOG_LEVELS = Object.freeze([
  ...ACTIVE_LOG_LEVELS,
  'silent',
] as const);

/** Emittable record severity level (`'silent'` is never emitted to a sink). */
export type ActiveLogLevel = (typeof ACTIVE_LOG_LEVELS)[number];

/** Threshold configuration level (`'silent'` disables all emission). */
export type LogLevel = (typeof LOG_LEVELS)[number];

/**
 * Structured key-value attributes attached to a log call or `child()` logger.
 * - `error` is a reserved contextual input key: when non-nullish, core extracts and normalizes it
 *   into `LogRecord.error` via `serializeError()` and strips raw `error` from `LogRecord.attributes`.
 * - Valid W3C `traceId` / `spanId` / `traceFlags` values in attributes are promoted to top-level `LogRecord` fields.
 */
export type LogAttributes = Readonly<Record<string, unknown>> & {
  readonly error?: unknown;
};

/** OpenTelemetry Resource primitive attribute value. */
export type LogResourceValue =
  | string
  | number
  | boolean
  | readonly string[]
  | readonly number[]
  | readonly boolean[];

/** Immutable entity metadata (e.g. `{'service.name': 'example-api', 'service.version': '1.0.0'}`). */
export type LogResource = Readonly<Record<string, LogResourceValue>>;

/** W3C Trace Context fields correlated with a log record. */
export interface TraceContext {
  /** 32-char lowercase hex string, non-zero (`^[0-9a-f]{32}$`). */
  readonly traceId: string;
  /** 16-char lowercase hex string, non-zero (`^[0-9a-f]{16}$`). */
  readonly spanId?: string;
  /** 8-bit W3C trace-flags integer (`0..255`, e.g. `1` when sampled). */
  readonly traceFlags?: number;
}

/** Dynamic per-call ambient context returned by `CreateLoggerOptions.context` (e.g. from `AsyncLocalStorage`). */
export interface LogContext {
  readonly attributes?: LogAttributes;
  readonly trace?: TraceContext;
}

/** Normalized, JSON-safe representation of an `Error`, `BaseError`, or non-Error thrown value. */
export interface SerializedError {
  /** Exception class/type name (maps to OTel `exception.type`). */
  readonly type: string;
  /** Human-readable error message (maps to OTel `exception.message`). */
  readonly message: string;
  /** Runtime stack trace string when available (combined with `cause` chain for OTel `exception.stacktrace`). */
  readonly stack?: string;
  /** Machine-readable code from `BaseError.code` or string `ErrnoException.code` (e.g. `'ECONNREFUSED'`). */
  readonly code?: string;
  /** Semantic `BaseError.category` when `isBaseError(err)` holds. */
  readonly category?: ErrorCategory;
  /** `BaseError.retryable` hint when `isBaseError(err)` holds. */
  readonly retryable?: boolean;
  /** Bounded, cycle-safe causal chain (`Error.cause`). */
  readonly cause?: SerializedError;
}

/** Immutable normalized record delivered to every `LogSink`. */
export interface LogRecord {
  /** Unix epoch milliseconds (`Date.now()`). */
  readonly timestamp: number;
  /** Active severity level (`'debug' | 'info' | 'warn' | 'error'`). */
  readonly level: ActiveLogLevel;
  /** Primary human-readable log message. */
  readonly message: string;
  /** Frozen, JSON-safe structured attributes (`undefined` top-level values omitted). */
  readonly attributes: Readonly<Record<string, unknown>>;
  /** Normalized exception when `{error}` was supplied. */
  readonly error?: SerializedError;
  /** Optional static OpenTelemetry Resource attributes. */
  readonly resource?: LogResource;
  /** Optional validated W3C `trace-id` (`32` lowercase hex, non-zero). */
  readonly traceId?: string;
  /** Optional validated W3C `span-id` (`16` lowercase hex, non-zero). */
  readonly spanId?: string;
  /** Optional validated W3C `trace-flags` (`0..255`). */
  readonly traceFlags?: number;
}

/** Synchronous, side-effecting sink function consuming a normalized `LogRecord`. */
export type LogSink = (record: LogRecord) => void;

export interface Logger {
  readonly level: LogLevel;
  isLevelEnabled(level: ActiveLogLevel): boolean;
  debug(message: string, attributes?: LogAttributes): void;
  info(message: string, attributes?: LogAttributes): void;
  warn(message: string, attributes?: LogAttributes): void;
  error(message: string, attributes?: LogAttributes): void;
  /** Returns a new immutable child `Logger` sharing `level`, `sink`, `resource`, and `context` with merged `bindings`. */
  child(bindings: LogAttributes): Logger;
}

/**
 * Structural console contract compatible with `tsconfig.build.json` (`"lib": ["ES2023"]`, `"types": []`),
 * `@types/node`, Browser DOM `Console`, and `@typescript-eslint/unbound-method`.
 */
export interface ConsoleLike {
  readonly debug?: (...args: unknown[]) => void;
  readonly info?: (...args: unknown[]) => void;
  readonly warn?: (...args: unknown[]) => void;
  readonly error?: (...args: unknown[]) => void;
  readonly log?: (...args: unknown[]) => void;
}

interface GlobalWithOptionalConsole {
  readonly console?: ConsoleLike;
}

/**
 * Resolves an explicit `options.console` target or falls back to `globalThis.console`
 * without requiring DOM or Node ambient type libraries.
 */
export function resolveConsoleTarget(options?: {
  readonly console?: ConsoleLike;
}): ConsoleLike | undefined {
  if (options !== undefined && 'console' in options) {
    return options.console;
  }
  return (globalThis as GlobalWithOptionalConsole).console;
}

/**
 * Invokes `target[level]` (falling back to `target.log`) with `this` bound to `target`
 * so browser `Console` methods never throw `Illegal invocation`.
 */
export function dispatchToConsole(
  target: ConsoleLike | undefined,
  level: ActiveLogLevel,
  args: readonly unknown[],
): void {
  if (target === undefined) {
    return;
  }
  const method = target[level] ?? target.log;
  if (method !== undefined) {
    method.apply(target, [...args]);
  }
}
