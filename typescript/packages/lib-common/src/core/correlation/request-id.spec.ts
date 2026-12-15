import {describe, expect, it} from 'vitest';
import {
  DEFAULT_MAX_REQUEST_ID_LENGTH,
  REQUEST_ID_HEADER,
  generateRequestId,
  isValidRequestId,
  resolveRequestId,
  sanitizeRequestId,
} from './request-id.js';

const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('Request / correlation ID primitives', () => {
  it('validates, sanitizes, and resolves bounded correlation IDs against header/log injection', () => {
    expect(REQUEST_ID_HEADER).toBe('x-request-id');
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
});
