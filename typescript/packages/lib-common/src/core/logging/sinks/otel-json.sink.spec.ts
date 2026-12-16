import {describe, expect, it} from 'vitest';
import {UpstreamError} from '../../errors/standard-errors.js';
import {buildLogRecord} from '../serialize.js';
import type {ConsoleLike, LogRecord} from '../types.js';
import {
  createOtelJsonSink,
  formatOtelJsonLine,
  toOtelLogRecord,
} from './otel-json.sink.js';

const FIXED_EPOCH_MS = Date.parse('2026-12-16T06:20:49.123Z');
const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736';
const SPAN_ID = '00f067aa0ba902b7';

describe('OpenTelemetry Logs Data Model JSON sink', () => {
  it('maps LogRecord levels, attributes, resource, W3C trace context, and OTel exception semantic conventions', () => {
    const cause = new Error('socket hang up');
    const error = new UpstreamError('Payment gateway failed', {cause});

    const record = buildLogRecord({
      level: 'error',
      message: 'Charge request failed',
      timestamp: FIXED_EPOCH_MS,
      attributes: {
        orderId: 'ord-99',
        traceId: TRACE_ID,
        spanId: SPAN_ID,
        traceFlags: 1,
        error,
      },
      resource: {
        'service.name': 'billing-worker',
        'service.version': '2.0.0',
      },
    });

    const otel = toOtelLogRecord(record, {
      resource: {
        'service.name': 'overridden-default',
        'deployment.environment': 'production',
      },
    });

    expect(Object.isFrozen(otel)).toBe(true);
    expect(otel.timestamp).toBe('2026-12-16T06:20:49.123Z');
    expect(otel.severityNumber).toBe(17);
    expect(otel.severityText).toBe('ERROR');
    expect(otel.body).toBe('Charge request failed');
    expect(otel.traceId).toBe(TRACE_ID);
    expect(otel.spanId).toBe(SPAN_ID);
    expect(otel.traceFlags).toBe(1);
    expect(otel.resource).toEqual({
      'service.name': 'billing-worker',
      'service.version': '2.0.0',
      'deployment.environment': 'production',
    });
    expect(otel.attributes.orderId).toBe('ord-99');
    expect(otel.attributes['exception.type']).toBe('UpstreamError');
    expect(otel.attributes['exception.message']).toBe('Payment gateway failed');
    expect(otel.attributes['exception.stacktrace']).toEqual(
      expect.stringContaining('Caused by:'),
    );
  });

  it('maps all severity numbers (5, 9, 13, 17) and omits optional fields when empty', () => {
    const expectations = [
      {level: 'debug', severityNumber: 5, severityText: 'DEBUG'},
      {level: 'info', severityNumber: 9, severityText: 'INFO'},
      {level: 'warn', severityNumber: 13, severityText: 'WARN'},
      {level: 'error', severityNumber: 17, severityText: 'ERROR'},
    ] as const;

    for (const item of expectations) {
      const record = buildLogRecord({
        level: item.level,
        message: `msg-${item.level}`,
        timestamp: FIXED_EPOCH_MS,
      });
      const otel = toOtelLogRecord(record);
      expect(otel).toEqual({
        timestamp: '2026-12-16T06:20:49.123Z',
        severityNumber: item.severityNumber,
        severityText: item.severityText,
        body: `msg-${item.level}`,
        attributes: {},
      });
      expect('resource' in otel).toBe(false);
      expect('traceId' in otel).toBe(false);
      expect('spanId' in otel).toBe(false);
      expect('traceFlags' in otel).toBe(false);
    }

    const stringThrownRecord = buildLogRecord({
      level: 'warn',
      message: 'Non-error rejection',
      timestamp: FIXED_EPOCH_MS,
      attributes: {error: 'plain-rejection'},
    });
    const stringOtel = toOtelLogRecord(stringThrownRecord);
    expect(stringOtel.attributes).toEqual({
      'exception.type': 'NonErrorException',
      'exception.message': 'plain-rejection',
    });
    expect('exception.stacktrace' in stringOtel.attributes).toBe(false);
  });

  it('produces strict single-line NDJSON escaping newlines and U+2028 / U+2029 separators', () => {
    const record = buildLogRecord({
      level: 'info',
      message: 'Line1\nLine2\r\nSepA\u2028SepB\u2029End',
      timestamp: FIXED_EPOCH_MS,
      attributes: {
        note: 'nested\u2028separator\u2029here',
      },
    });

    const jsonLine = formatOtelJsonLine(record);
    expect(jsonLine).not.toContain('\n');
    expect(jsonLine).not.toContain('\r');
    expect(jsonLine).not.toContain('\u2028');
    expect(jsonLine).not.toContain('\u2029');
    expect(jsonLine).toContain('\\u2028');
    expect(jsonLine).toContain('\\u2029');

    const parsed = JSON.parse(jsonLine) as Record<string, unknown>;
    expect(parsed.body).toBe('Line1\nLine2\r\nSepA\u2028SepB\u2029End');
    expect(parsed.attributes).toEqual({
      note: 'nested\u2028separator\u2029here',
    });
  });

  it('dispatches via custom write callback or ConsoleLike while preserving receiver this-binding', () => {
    const written: {readonly line: string; readonly record: LogRecord}[] = [];
    const writerSink = createOtelJsonSink({
      resource: {'service.name': 'api'},
      write: (line, rec) => {
        written.push({line, record: rec});
      },
    });

    const record = buildLogRecord({
      level: 'info',
      message: 'Server started',
      timestamp: FIXED_EPOCH_MS,
    });
    writerSink(record);

    expect(written).toHaveLength(1);
    const parsed = JSON.parse(written[0]?.line ?? '{}') as Record<
      string,
      unknown
    >;
    expect(parsed).toMatchObject({
      severityNumber: 9,
      severityText: 'INFO',
      body: 'Server started',
      resource: {'service.name': 'api'},
    });

    const consoleCalls: {readonly method: string; readonly line: string}[] = [];
    const strictConsole: ConsoleLike = {
      info(this: unknown, ...args: unknown[]) {
        if (this !== strictConsole) {
          throw new TypeError('Illegal invocation');
        }
        consoleCalls.push({method: 'info', line: String(args[0])});
      },
      log(this: unknown, ...args: unknown[]) {
        if (this !== strictConsole) {
          throw new TypeError('Illegal invocation');
        }
        consoleCalls.push({method: 'log', line: String(args[0])});
      },
    };

    const consoleSink = createOtelJsonSink({console: strictConsole});
    consoleSink(record);
    consoleSink(
      buildLogRecord({
        level: 'warn',
        message: 'Fallback to log',
        timestamp: FIXED_EPOCH_MS,
      }),
    );

    expect(consoleCalls).toHaveLength(2);
    expect(consoleCalls[0]?.method).toBe('info');
    expect(consoleCalls[1]?.method).toBe('log');

    const silentConsoleSink = createOtelJsonSink({console: undefined});
    expect(() => {
      silentConsoleSink(record);
    }).not.toThrow();
  });
});
