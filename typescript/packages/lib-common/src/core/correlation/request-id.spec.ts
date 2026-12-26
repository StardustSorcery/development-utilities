import {describe, expect, it} from 'vitest';
import {
  DEFAULT_MAX_REQUEST_ID_LENGTH,
  REQUEST_ID_HEADER,
  TRACEPARENT_HEADER,
  generateRequestId,
  isValidRequestId,
  parseW3cTraceparent,
  resolveRequestId,
  sanitizeRequestId,
} from './request-id.js';

const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('Request / correlation ID primitives', () => {
  it('validates, sanitizes, and resolves bounded correlation IDs against header/log injection', () => {
    expect(REQUEST_ID_HEADER).toBe('x-request-id');
    expect(TRACEPARENT_HEADER).toBe('traceparent');
    expect(DEFAULT_MAX_REQUEST_ID_LENGTH).toBe(128);

    expect(isValidRequestId('req-integration-42')).toBe(true);
    expect(isValidRequestId('trace_01.span:99')).toBe(true);
    expect(isValidRequestId('a'.repeat(128))).toBe(true);

    for (const invalid of [
      '',
      'a'.repeat(129),
      ' req-1 ',
      'req 1',
      'req\r\nSet-Cookie: evil=1',
      'req\nINFO forged',
      'req\u001b[31mred',
      '<script>',
    ]) {
      expect(isValidRequestId(invalid)).toBe(false);
    }

    expect(() => isValidRequestId('req-1', 0)).toThrow(RangeError);

    expect(sanitizeRequestId('  req-abc_123:01.2  ')).toBe('req-abc_123:01.2');
    expect(sanitizeRequestId(['  first-id  ', 'second-id'])).toBe('first-id');

    for (const badHeader of [
      undefined,
      null,
      '',
      '   ',
      [],
      'valid\r\n',
      'valid\n',
      'valid\t',
      'valid\u0000',
      'x'.repeat(129),
    ]) {
      expect(sanitizeRequestId(badHeader)).toBeUndefined();
    }

    const generated = generateRequestId();
    expect(generated).toMatch(UUID_V4_PATTERN);
    expect(resolveRequestId('  client-req-99  ')).toBe('client-req-99');
    expect(resolveRequestId('bad\r\nheader')).toMatch(UUID_V4_PATTERN);
    expect(
      resolveRequestId('too-long-id', {
        maxLength: 6,
        generate: () => 'gen-01',
      }),
    ).toBe('gen-01');
    expect(() =>
      resolveRequestId(undefined, {generate: () => 'invalid id!'}),
    ).toThrow(RangeError);
  });

  it('parses W3C traceparent headers into frozen TraceContext and rejects malformed inputs', () => {
    const parsed = parseW3cTraceparent(
      ' \t00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01\t ',
    );
    expect(parsed).toEqual({
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      spanId: '00f067aa0ba902b7',
      traceFlags: 1,
    });
    expect(Object.isFrozen(parsed)).toBe(true);

    expect(
      parseW3cTraceparent([
        '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00',
      ]),
    ).toEqual({
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      spanId: '00f067aa0ba902b7',
      traceFlags: 0,
    });

    // Future version (> 00 and != ff) permits trailing dash-separated fields per W3C Trace Context §3.2.2.5
    expect(
      parseW3cTraceparent(
        '01-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-ff-extra-data',
      ),
    ).toEqual({
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      spanId: '00f067aa0ba902b7',
      traceFlags: 255,
    });

    for (const invalid of [
      undefined,
      null,
      '',
      '   ',
      [],
      [
        '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
        '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00',
      ],
      // Invalid version ff
      'ff-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
      // Version 00 forbids trailing fields
      '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01-extra',
      // All-zero traceId
      '00-00000000000000000000000000000000-00f067aa0ba902b7-01',
      // All-zero spanId
      '00-4bf92f3577b34da6a3ce929d0e0e4736-0000000000000000-01',
      // Uppercase hex rejected by W3C spec
      '00-4BF92F3577B34DA6A3CE929D0E0E4736-00f067aa0ba902b7-01',
      // Control characters / CRLF injection
      '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01\r\n',
      '01-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01-bad space',
    ]) {
      expect(parseW3cTraceparent(invalid)).toBeUndefined();
    }
  });
});
