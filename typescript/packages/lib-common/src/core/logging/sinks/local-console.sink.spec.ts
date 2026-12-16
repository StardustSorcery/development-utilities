import {describe, expect, it} from 'vitest';
import {ConflictError} from '../../errors/standard-errors.js';
import {buildLogRecord} from '../serialize.js';
import type {ConsoleLike} from '../types.js';
import {
  createLocalConsoleSink,
  formatLocalConsoleLine,
} from './local-console.sink.js';

const FIXED_EPOCH_MS = Date.parse('2026-12-16T06:20:49.123Z');
const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736';
const SPAN_ID = '00f067aa0ba902b7';

describe('Local console sink', () => {
  it('formats padded plain-text lines with zero ANSI escape codes and omits empty context braces', () => {
    const line = formatLocalConsoleLine(
      buildLogRecord({
        level: 'info',
        message: 'Listening on port 3000',
        timestamp: FIXED_EPOCH_MS,
      }),
    );

    expect(line).toBe('2026-12-16T06:20:49.123Z INFO  Listening on port 3000');
    expect(line).not.toContain('{}');
    expect(line.includes('\u001b')).toBe(false);

    const withContext = formatLocalConsoleLine(
      buildLogRecord({
        level: 'debug',
        message: 'Resolved task',
        timestamp: FIXED_EPOCH_MS,
        attributes: {
          taskId: 'task-42',
          traceId: TRACE_ID,
          spanId: SPAN_ID,
        },
      }),
    );

    expect(withContext).toBe(
      `2026-12-16T06:20:49.123Z DEBUG Resolved task {"traceId":"${TRACE_ID}","spanId":"${SPAN_ID}","taskId":"task-42"}`,
    );
  });

  it('escapes control characters and ANSI sequences against terminal log injection while preserving Unicode', () => {
    const injected = formatLocalConsoleLine(
      buildLogRecord({
        level: 'warn',
        message:
          'Bad input \u001b[31mRED\u001b[0m\r\n2026-12-16T00:00:00.000Z INFO  Forged\t\u0000\u007f\u009b\u2028\u2029 完了 🚀',
        timestamp: FIXED_EPOCH_MS,
      }),
    );

    expect(injected.split('\n')).toHaveLength(1);
    expect(injected.includes('\u001b')).toBe(false);
    expect(injected.includes('\r')).toBe(false);
    expect(injected.includes('\u2028')).toBe(false);
    expect(injected.includes('\u2029')).toBe(false);
    expect(injected).toContain(
      'WARN  Bad input \\x1b[31mRED\\x1b[0m\\r\\n2026-12-16T00:00:00.000Z INFO  Forged\\t\\x00\\x7f\\x9b\\u2028\\u2029 完了 🚀',
    );

    const attrAndErrorInjection = formatLocalConsoleLine(
      buildLogRecord({
        level: 'error',
        message: 'Lookup failed',
        timestamp: FIXED_EPOCH_MS,
        attributes: {
          rawAttr: 'bad\u007fdel-and-\u009b31mc1-csi\u2028\u2029',
          error: new ConflictError(
            'Title \u001b[31mANSI\u001b[0m\roverwrite\u2028sep',
            {
              cause: new Error('Cause \u009b32mC1\u007f\rcarriage\u2029end'),
            },
          ),
        },
      }),
    );

    expect(attrAndErrorInjection.includes('\u001b')).toBe(false);
    expect(attrAndErrorInjection.includes('\u009b')).toBe(false);
    expect(attrAndErrorInjection.includes('\u007f')).toBe(false);
    expect(attrAndErrorInjection.includes('\r')).toBe(false);
    expect(attrAndErrorInjection.includes('\u2028')).toBe(false);
    expect(attrAndErrorInjection.includes('\u2029')).toBe(false);
    expect(attrAndErrorInjection).toContain(
      '{"rawAttr":"bad\\u007fdel-and-\\u009b31mc1-csi\\u2028\\u2029"}',
    );
    expect(attrAndErrorInjection).toContain(
      'Title \\x1b[31mANSI\\x1b[0m\\roverwrite\\u2028sep',
    );
    expect(attrAndErrorInjection).toContain(
      'Cause \\x9b32mC1\\x7f\\rcarriage\\u2029end',
    );
    // Stack line breaks (\n) remain intact
    expect(attrAndErrorInjection.split('\n').length).toBeGreaterThan(2);
  });

  it('preserves valid top-level traceId and spanId first in inline context even when malformed trace attributes exist', () => {
    const record = buildLogRecord({
      level: 'info',
      message: 'Correlated event',
      timestamp: FIXED_EPOCH_MS,
      context: {
        trace: {
          traceId: TRACE_ID,
          spanId: SPAN_ID,
        },
      },
      attributes: {
        traceId: 'malformed-non-w3c-trace',
        spanId: 'malformed-span',
        userId: 'u-1',
      },
    });

    const line = formatLocalConsoleLine(record);
    expect(line).toBe(
      `2026-12-16T06:20:49.123Z INFO  Correlated event {"traceId":"${TRACE_ID}","spanId":"${SPAN_ID}","userId":"u-1"}`,
    );
  });

  it('appends causal stack traces on error records and dispatches safely to ConsoleLike', () => {
    const err = new ConflictError('Duplicate title', {
      cause: new Error('unique constraint tasks_title_key'),
    });
    const record = buildLogRecord({
      level: 'error',
      message: 'Failed creating task',
      timestamp: FIXED_EPOCH_MS,
      attributes: {requestId: 'req-1', error: err},
    });

    const calls: {readonly level: string; readonly text: string}[] = [];
    const mockConsole: ConsoleLike = {
      error(this: unknown, ...args: unknown[]) {
        if (this !== mockConsole) {
          throw new TypeError('Illegal invocation');
        }
        calls.push({level: 'error', text: String(args[0])});
      },
    };

    const sink = createLocalConsoleSink({console: mockConsole});
    sink(record);

    expect(calls).toHaveLength(1);
    const rendered = calls[0]?.text ?? '';
    expect(rendered).toContain(
      '2026-12-16T06:20:49.123Z ERROR Failed creating task {"requestId":"req-1"}\n',
    );
    expect(rendered).toContain('Duplicate title');
    expect(rendered).toContain('Caused by:');
    expect(rendered).toContain('unique constraint tasks_title_key');
  });
});
