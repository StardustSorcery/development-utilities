import {OTEL_SEVERITY_NUMBER, OTEL_SEVERITY_TEXT} from '../level.js';
import {
  formatIsoTimestamp,
  formatSerializedErrorStack,
  freezeLogResource,
  normalizeLogAttributes,
  stringifySingleLineJson,
} from '../serialize.js';
import {
  dispatchToConsole,
  resolveConsoleTarget,
  type ConsoleLike,
  type LogRecord,
  type LogResource,
  type LogSink,
} from '../types.js';

export type OtelSeverityNumber = 5 | 9 | 13 | 17;
export type OtelSeverityText = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';

export interface OtelLogRecord {
  /** RFC 3339 / ISO-8601 UTC timestamp (`"2026-12-16T06:20:49.123Z"`). */
  readonly timestamp: string;
  /** OpenTelemetry `SeverityNumber` (`DEBUG=5`, `INFO=9`, `WARN=13`, `ERROR=17`). */
  readonly severityNumber: OtelSeverityNumber;
  /** OpenTelemetry `SeverityText` (`'DEBUG' | 'INFO' | 'WARN' | 'ERROR'`). */
  readonly severityText: OtelSeverityText;
  /** Primary log message (`LogRecord.message`). */
  readonly body: string;
  /** Structured attributes + OTel `exception.*` semantic conventions. */
  readonly attributes: Readonly<Record<string, unknown>>;
  /** Optional OpenTelemetry Resource attributes (omitted when undefined or empty). */
  readonly resource?: LogResource;
  /** Optional W3C `trace-id` (`32` lowercase hex). */
  readonly traceId?: string;
  /** Optional W3C `span-id` (`16` lowercase hex). */
  readonly spanId?: string;
  /** Optional W3C `trace-flags` (`0..255`). */
  readonly traceFlags?: number;
}

export interface OtelJsonSinkOptions {
  /** Static resource attributes merged with `record.resource` (`record.resource` overrides collisions). */
  readonly resource?: LogResource;
  /** Custom line writer receiving a single-line JSON string (no trailing `\n`). */
  readonly write?: (jsonLine: string, record: LogRecord) => void;
  /** Fallback console target used when `write` is omitted. Defaults to `globalThis.console`. */
  readonly console?: ConsoleLike;
}

function mergeLogResources(
  sinkResource?: LogResource,
  recordResource?: LogResource,
): LogResource | undefined {
  if (sinkResource === undefined) {
    return freezeLogResource(recordResource);
  }
  if (recordResource === undefined) {
    return freezeLogResource(sinkResource);
  }
  return freezeLogResource({
    ...sinkResource,
    ...recordResource,
  });
}

/**
 * Maps a normalized {@link LogRecord} to an OpenTelemetry Logs Data Model {@link OtelLogRecord}
 * including OTel Exception Semantic Conventions (`exception.type`, `exception.message`, `exception.stacktrace`).
 */
export function toOtelLogRecord(
  record: LogRecord,
  options?: Pick<OtelJsonSinkOptions, 'resource'>,
): OtelLogRecord {
  const normalizedAttributes = normalizeLogAttributes(record.attributes);
  const attributes =
    record.error !== undefined
      ? Object.freeze({
          'exception.type': record.error.type,
          'exception.message': record.error.message,
          ...(record.error.stack !== undefined ||
          record.error.cause !== undefined
            ? {
                'exception.stacktrace': formatSerializedErrorStack(
                  record.error,
                ),
              }
            : {}),
          ...normalizedAttributes,
        })
      : normalizedAttributes;

  const resource = mergeLogResources(options?.resource, record.resource);

  return Object.freeze({
    timestamp: formatIsoTimestamp(record.timestamp),
    severityNumber: OTEL_SEVERITY_NUMBER[record.level],
    severityText: OTEL_SEVERITY_TEXT[record.level],
    body: record.message,
    attributes,
    ...(resource !== undefined ? {resource} : {}),
    ...(record.traceId !== undefined ? {traceId: record.traceId} : {}),
    ...(record.spanId !== undefined ? {spanId: record.spanId} : {}),
    ...(record.traceFlags !== undefined ? {traceFlags: record.traceFlags} : {}),
  });
}

/**
 * Serializes a {@link LogRecord} into a single-line NDJSON string adhering to the OpenTelemetry Logs Data Model
 * (escaping `\u2028` and `\u2029` line separators).
 */
export function formatOtelJsonLine(
  record: LogRecord,
  options?: Pick<OtelJsonSinkOptions, 'resource'>,
): string {
  return stringifySingleLineJson(toOtelLogRecord(record, options));
}

/**
 * Creates a server-grade OpenTelemetry NDJSON {@link LogSink}.
 */
export function createOtelJsonSink(options?: OtelJsonSinkOptions): LogSink {
  const staticResource = freezeLogResource(options?.resource);
  const resourceOption =
    staticResource !== undefined ? {resource: staticResource} : undefined;
  const customWrite = options?.write;

  return record => {
    const line = formatOtelJsonLine(record, resourceOption);
    if (customWrite !== undefined) {
      customWrite(line, record);
      return;
    }
    dispatchToConsole(resolveConsoleTarget(options), record.level, [line]);
  };
}
