import {OTEL_SEVERITY_TEXT} from '../level.js';
import {
  formatIsoTimestamp,
  formatSerializedErrorStack,
  normalizeLogAttributes,
} from '../serialize.js';
import {
  dispatchToConsole,
  resolveConsoleTarget,
  type ConsoleLike,
  type LogRecord,
  type LogSink,
} from '../types.js';

export interface LocalConsoleSinkOptions {
  /** Target console; defaults to `globalThis.console`. */
  readonly console?: ConsoleLike;
}

function sanitizeSingleLineMessage(message: string): string {
  let sanitized = '';
  for (let i = 0; i < message.length; i += 1) {
    const code = message.charCodeAt(i);
    if (code === 0x0a) {
      sanitized += '\\n';
    } else if (code === 0x0d) {
      sanitized += '\\r';
    } else if (code === 0x09) {
      sanitized += '\\t';
    } else if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      sanitized += `\\x${code.toString(16).padStart(2, '0')}`;
    } else if (code === 0x2028) {
      sanitized += '\\u2028';
    } else if (code === 0x2029) {
      sanitized += '\\u2029';
    } else {
      sanitized += message[i] ?? '';
    }
  }
  return sanitized;
}

function sanitizeMultilineStack(stack: string): string {
  let sanitized = '';
  for (let i = 0; i < stack.length; i += 1) {
    const code = stack.charCodeAt(i);
    if (code === 0x0a || code === 0x09) {
      sanitized += stack[i] ?? '';
    } else if (code === 0x0d) {
      sanitized += '\\r';
    } else if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      sanitized += `\\x${code.toString(16).padStart(2, '0')}`;
    } else if (code === 0x2028) {
      sanitized += '\\u2028';
    } else if (code === 0x2029) {
      sanitized += '\\u2029';
    } else {
      sanitized += stack[i] ?? '';
    }
  }
  return sanitized;
}

function stringifyTerminalInlineJson(value: unknown): string {
  const rawJson = JSON.stringify(value);
  let escaped = '';
  for (let i = 0; i < rawJson.length; i += 1) {
    const code = rawJson.charCodeAt(i);
    if (code >= 0x7f && code <= 0x9f) {
      escaped += `\\u${code.toString(16).padStart(4, '0')}`;
    } else if (code === 0x2028) {
      escaped += '\\u2028';
    } else if (code === 0x2029) {
      escaped += '\\u2029';
    } else {
      escaped += rawJson[i] ?? '';
    }
  }
  return escaped;
}

/**
 * Formats a {@link LogRecord} into a human-readable local dev / CLI text line
 * (`<ISO-timestamp> <LEVEL-padded-5> <sanitized-message>[ <compact-JSON-context>]` + optional causal stacktrace),
 * escaping control characters against terminal log-line spoofing and ANSI/C1 injection.
 */
export function formatLocalConsoleLine(record: LogRecord): string {
  const timestamp = formatIsoTimestamp(record.timestamp);
  const levelBadge = OTEL_SEVERITY_TEXT[record.level].padEnd(5, ' ');
  const safeMessage = sanitizeSingleLineMessage(record.message);

  const normalizedAttrs = normalizeLogAttributes(record.attributes);
  const inlineContext: Record<string, unknown> = {
    ...(record.traceId !== undefined ? {traceId: record.traceId} : {}),
    ...(record.spanId !== undefined ? {spanId: record.spanId} : {}),
    ...normalizedAttrs,
  };
  if (record.traceId !== undefined) {
    inlineContext.traceId = record.traceId;
  }
  if (record.spanId !== undefined) {
    inlineContext.spanId = record.spanId;
  }

  const contextSuffix =
    Object.keys(inlineContext).length > 0
      ? ` ${stringifyTerminalInlineJson(inlineContext)}`
      : '';

  const errorSuffix =
    record.error !== undefined
      ? `\n${sanitizeMultilineStack(formatSerializedErrorStack(record.error))}`
      : '';

  return `${timestamp} ${levelBadge} ${safeMessage}${contextSuffix}${errorSuffix}`;
}

/**
 * Creates a human-readable local CLI / development `console` {@link LogSink} with zero ANSI escape codes.
 */
export function createLocalConsoleSink(
  options?: LocalConsoleSinkOptions,
): LogSink {
  return record => {
    dispatchToConsole(resolveConsoleTarget(options), record.level, [
      formatLocalConsoleLine(record),
    ]);
  };
}
