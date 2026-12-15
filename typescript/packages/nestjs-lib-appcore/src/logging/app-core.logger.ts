import {
  ConsoleLogger,
  Inject,
  Injectable,
  Optional,
  type ConsoleLoggerOptions,
  type LogLevel,
} from '@nestjs/common';
import {getRequestId} from '../request-context/request-context.service.js';

/**
 * Injection token for {@link AppCoreLoggerOptions}.
 */
export const APP_CORE_LOGGER_OPTIONS = Symbol('APP_CORE_LOGGER_OPTIONS');

/**
 * Options for {@link AppCoreLogger} (standard NestJS {@link ConsoleLoggerOptions}).
 */
export type AppCoreLoggerOptions = ConsoleLoggerOptions;

interface JsonLogFormatOptions {
  context: string;
  logLevel: LogLevel;
  writeStreamType?: 'stdout' | 'stderr';
  errorStack?: unknown;
}

interface BaseJsonLogObject {
  level: LogLevel;
  pid: number;
  timestamp: number;
  message: unknown;
  context?: string;
  stack?: unknown;
}

function stringifyUnknownValue(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint' ||
    typeof value === 'symbol' ||
    value === undefined ||
    value === null
  ) {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return '[unserializable value]';
  }
}

/**
 * Formats an unknown thrown exception (including nested `Error.cause`) into a diagnostic string
 * suitable for NestJS `Logger.error(...)` server-side output.
 */
export function formatErrorForLog(exception: unknown): string {
  if (exception instanceof Error) {
    const causeSuffix =
      exception.cause instanceof Error
        ? `\nCaused by: ${exception.cause.stack ?? `${exception.cause.name}: ${exception.cause.message}`}`
        : exception.cause !== undefined
          ? `\nCaused by: ${stringifyUnknownValue(exception.cause)}`
          : '';
    return `${exception.stack ?? `${exception.name}: ${exception.message}`}${causeSuffix}`;
  }
  return stringifyUnknownValue(exception);
}

/**
 * Correlation-aware NestJS {@link ConsoleLogger} subclass.
 *
 * - Defaults `json` to `true` when `process.env.NODE_ENV === 'production'` (overridable via `options.json`).
 * - Automatically enriches structured JSON log objects (`requestId`) and plain-text context tags
 *   (`requestId=<id>`) whenever executing inside an active `AsyncLocalStorage` {@link RequestContext}.
 * - Directly compatible with `app.useLogger(app.get(AppCoreLogger))`.
 */
@Injectable()
export class AppCoreLogger extends ConsoleLogger {
  constructor(
    @Optional()
    @Inject(APP_CORE_LOGGER_OPTIONS)
    options: ConsoleLoggerOptions = {},
  ) {
    super({
      ...options,
      json: options.json ?? process.env.NODE_ENV === 'production',
    });
  }

  protected override getJsonLogObject(
    message: unknown,
    options: JsonLogFormatOptions,
  ): BaseJsonLogObject & Record<string, unknown> {
    const base = super.getJsonLogObject(message, options);
    const activeRequestId = getRequestId();
    if (activeRequestId === undefined) {
      return base;
    }
    return {
      ...base,
      requestId: activeRequestId,
    };
  }

  protected override formatContext(context: string): string {
    const activeRequestId = getRequestId();
    if (activeRequestId === undefined) {
      return super.formatContext(context);
    }
    const tag = `requestId=${activeRequestId}`;
    return super.formatContext(context !== '' ? `${context} ${tag}` : tag);
  }
}
