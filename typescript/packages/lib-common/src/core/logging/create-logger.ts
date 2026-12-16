import {assertValidLogLevel, isLogLevelEnabled} from './level.js';
import {buildLogRecord, freezeLogResource} from './serialize.js';
import {createLocalConsoleSink} from './sinks/local-console.sink.js';
import {createOtelJsonSink} from './sinks/otel-json.sink.js';
import {createWebConsoleSink} from './sinks/web-console.sink.js';
import type {
  ActiveLogLevel,
  LogAttributes,
  LogContext,
  Logger,
  LogLevel,
  LogResource,
  LogSink,
} from './types.js';

const LOG_PRESETS = ['local', 'server', 'web'] as const;
export type LogPreset = (typeof LOG_PRESETS)[number];

const LOG_PRESET_SET: ReadonlySet<string> = new Set(LOG_PRESETS);

export interface CreateLoggerOptions {
  /** Minimum enabled log level. @default 'info' */
  readonly level?: LogLevel;
  /** Built-in environment preset used when `sink` is omitted. @default 'server' (fail-safe structured OTel JSON) */
  readonly preset?: LogPreset;
  /** Explicit sink; takes precedence over `preset`. */
  readonly sink?: LogSink;
  /** Initial static contextual attributes inherited by records and `child()` loggers. */
  readonly bindings?: LogAttributes;
  /** Static OpenTelemetry Resource metadata (e.g. `{'service.name': 'web-app'}`). */
  readonly resource?: LogResource;
  /** Dynamic ambient context hook (e.g. reading `requestId` / `trace` from `AsyncLocalStorage` in `nestjs-lib-appcore`). */
  readonly context?: () => LogContext | undefined;
  /** Injectable epoch-ms clock for deterministic testing. @default Date.now */
  readonly now?: () => number;
}

/**
 * No-op {@link LogSink} that discards all records.
 */
export const noopSink: LogSink = () => {
  // Intentionally empty no-op sink.
};

function isLogPreset(value: unknown): value is LogPreset {
  return typeof value === 'string' && LOG_PRESET_SET.has(value);
}

function resolvePresetSink(preset: LogPreset): LogSink {
  if (!isLogPreset(preset)) {
    throw new RangeError(
      `Invalid log preset "${String(preset)}": expected one of ${LOG_PRESETS.join(', ')}.`,
    );
  }
  switch (preset) {
    case 'local':
      return createLocalConsoleSink();
    case 'web':
      return createWebConsoleSink();
    case 'server':
      return createOtelJsonSink();
  }
}

interface LoggerInternalConfig {
  readonly level: LogLevel;
  readonly sink: LogSink;
  readonly bindings: LogAttributes | undefined;
  readonly resource: LogResource | undefined;
  readonly context: (() => LogContext | undefined) | undefined;
  readonly now: () => number;
}

function instantiateLogger(config: LoggerInternalConfig): Logger {
  const emit = (
    activeLevel: ActiveLogLevel,
    message: string,
    attributes?: LogAttributes,
  ): void => {
    if (!isLogLevelEnabled(activeLevel, config.level)) {
      return;
    }

    const record = buildLogRecord({
      level: activeLevel,
      message,
      timestamp: config.now(),
      context: config.context?.(),
      bindings: config.bindings,
      attributes,
      resource: config.resource,
    });
    config.sink(record);
  };

  return Object.freeze({
    level: config.level,
    isLevelEnabled(candidate: ActiveLogLevel): boolean {
      return isLogLevelEnabled(candidate, config.level);
    },
    debug(message: string, attributes?: LogAttributes): void {
      emit('debug', message, attributes);
    },
    info(message: string, attributes?: LogAttributes): void {
      emit('info', message, attributes);
    },
    warn(message: string, attributes?: LogAttributes): void {
      emit('warn', message, attributes);
    },
    error(message: string, attributes?: LogAttributes): void {
      emit('error', message, attributes);
    },
    child(childBindings: LogAttributes): Logger {
      const mergedBindings: LogAttributes = Object.freeze({
        ...config.bindings,
        ...childBindings,
      });
      return instantiateLogger({
        ...config,
        bindings: mergedBindings,
      });
    },
  });
}

/**
 * Creates an immutable, universal {@link Logger} supporting local CLI `console`,
 * server OpenTelemetry NDJSON, and Web frontend DevTools presets or custom {@link LogSink}s.
 */
export function createLogger(options?: CreateLoggerOptions): Logger {
  const level = options?.level ?? 'info';
  assertValidLogLevel(level);

  const preset = options?.preset ?? 'server';
  if (!isLogPreset(preset)) {
    throw new RangeError(
      `Invalid log preset "${String(preset)}": expected one of ${LOG_PRESETS.join(', ')}.`,
    );
  }

  const sink = options?.sink ?? resolvePresetSink(preset);
  const bindings =
    options?.bindings !== undefined
      ? Object.freeze({...options.bindings})
      : undefined;
  const resource = freezeLogResource(options?.resource);

  return instantiateLogger({
    level,
    sink,
    bindings,
    resource,
    context: options?.context,
    now: options?.now ?? Date.now,
  });
}

/**
 * Shared immutable silent {@link Logger} instance performing zero allocations or side effects.
 */
export const NOOP_LOGGER: Logger = createLogger({
  level: 'silent',
  sink: noopSink,
});
