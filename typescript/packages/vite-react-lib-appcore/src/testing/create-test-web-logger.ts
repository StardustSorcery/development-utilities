import {
  createLogger,
  type LogAttributes,
  type LogContext,
  type LogLevel,
  type LogRecord,
  type LogResource,
  type Logger,
} from '@stardustsorcery/lib-common';

/**
 * Immutable normalized log record captured in memory by {@link createTestWebLogger}.
 */
export type TestWebLogRecord = LogRecord;

/**
 * Options for {@link createTestWebLogger}.
 */
export interface CreateTestWebLoggerOptions {
  /**
   * Minimum enabled log level (`'debug'` by default so unit tests capture all active severities).
   *
   * @default 'debug'
   */
  readonly level?: LogLevel;
  /** Initial static contextual attributes inherited by records and `child()` loggers. */
  readonly bindings?: LogAttributes;
  /** Static OpenTelemetry Resource metadata. */
  readonly resource?: LogResource;
  /** Dynamic ambient context hook. */
  readonly context?: () => LogContext | undefined;
  /** Injectable epoch-ms clock for deterministic assertions (`Date.now` by default). */
  readonly now?: () => number;
}

/**
 * Silent in-memory structured {@link Logger} harness returned by {@link createTestWebLogger}.
 */
export interface TestWebLoggerSuite {
  /** Silent `@stardustsorcery/lib-common` {@link Logger} writing records into {@link records}. */
  readonly logger: Logger;
  /** Live read-only view of captured {@link TestWebLogRecord} entries in emission order. */
  readonly records: readonly TestWebLogRecord[];
  /** Empties {@link records} in place between test assertions. */
  readonly clear: () => void;
}

const TEST_LOGGER_RECORDS = new WeakMap<
  Logger,
  {
    readonly records: readonly TestWebLogRecord[];
    readonly clear: () => void;
  }
>();

/**
 * Looks up the backing in-memory record store when `logger` was created via {@link createTestWebLogger}.
 *
 * @internal
 */
export function getRegisteredTestLoggerRecords(logger: Logger):
  | {
      readonly records: readonly TestWebLogRecord[];
      readonly clear: () => void;
    }
  | undefined {
  return TEST_LOGGER_RECORDS.get(logger);
}

/**
 * Creates a silent, console-free `@stardustsorcery/lib-common` {@link Logger} (`level: 'debug'` by default)
 * that records every emitted {@link TestWebLogRecord} (including `.child(...)` emissions) into memory.
 */
export function createTestWebLogger(
  options?: CreateTestWebLoggerOptions,
): TestWebLoggerSuite {
  const buffer: TestWebLogRecord[] = [];

  const logger = createLogger({
    level: options?.level ?? 'debug',
    ...(options?.bindings !== undefined ? {bindings: options.bindings} : {}),
    ...(options?.resource !== undefined ? {resource: options.resource} : {}),
    ...(options?.context !== undefined ? {context: options.context} : {}),
    ...(options?.now !== undefined ? {now: options.now} : {}),
    sink: (record: LogRecord): void => {
      buffer.push(record);
    },
  });

  const clear = (): void => {
    buffer.length = 0;
  };

  TEST_LOGGER_RECORDS.set(logger, {
    records: buffer,
    clear,
  });

  return Object.freeze({
    logger,
    records: buffer,
    clear,
  });
}
