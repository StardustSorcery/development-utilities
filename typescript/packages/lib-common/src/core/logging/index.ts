export {
  NOOP_LOGGER,
  createLogger,
  noopSink,
  type CreateLoggerOptions,
  type LogPreset,
} from './create-logger.js';
export {
  OTEL_SEVERITY_NUMBER,
  OTEL_SEVERITY_TEXT,
  isActiveLogLevel,
  isLogLevel,
  isLogLevelEnabled,
} from './level.js';
export {
  buildLogRecord,
  formatSerializedErrorStack,
  isValidSpanId,
  isValidTraceFlags,
  isValidTraceId,
  normalizeLogAttributes,
  serializeError,
  type BuildLogRecordOptions,
} from './serialize.js';
export {
  createLocalConsoleSink,
  formatLocalConsoleLine,
  type LocalConsoleSinkOptions,
} from './sinks/local-console.sink.js';
export {
  createOtelJsonSink,
  formatOtelJsonLine,
  toOtelLogRecord,
  type OtelJsonSinkOptions,
  type OtelLogRecord,
  type OtelSeverityNumber,
  type OtelSeverityText,
} from './sinks/otel-json.sink.js';
export {
  createWebConsoleSink,
  formatWebConsoleArgs,
  type WebConsoleSinkOptions,
} from './sinks/web-console.sink.js';
export {
  ACTIVE_LOG_LEVELS,
  LOG_LEVELS,
  type ActiveLogLevel,
  type ConsoleLike,
  type LogAttributes,
  type LogContext,
  type Logger,
  type LogLevel,
  type LogRecord,
  type LogResource,
  type LogResourceValue,
  type LogSink,
  type SerializedError,
  type TraceContext,
} from './types.js';
