import {describe, expect, it} from 'vitest';
import {
  mergeTrpcCorrelationHeaders,
  validateTrpcBatchOptions,
  validateTrpcClientUrl,
} from './client-core.js';

describe('client-core (@trpc/client-free shared helpers)', () => {
  it('validates endpoint URLs and batch options consistently', () => {
    const urlObj = new URL('https://api.example.com/trpc');
    expect(validateTrpcClientUrl(urlObj)).toBe(urlObj);
    expect(validateTrpcClientUrl('  http://localhost:3000/trpc  ')).toBe(
      'http://localhost:3000/trpc',
    );
    expect(() => validateTrpcClientUrl('   ')).toThrow(RangeError);

    expect(validateTrpcBatchOptions(undefined, false)).toEqual({
      enabled: false,
    });
    expect(validateTrpcBatchOptions(undefined, true)).toEqual({
      enabled: true,
    });
    expect(validateTrpcBatchOptions(true)).toEqual({enabled: true});
    expect(validateTrpcBatchOptions(false, true)).toEqual({enabled: false});
    expect(
      validateTrpcBatchOptions({maxItems: 10, maxURLLength: 2048}),
    ).toEqual({
      enabled: true,
      maxItems: 10,
      maxURLLength: 2048,
    });

    for (const bad of [
      {maxItems: 0},
      {maxItems: -1},
      {maxItems: 1.5},
      {maxURLLength: 0},
      {maxURLLength: Number.NaN},
      null as unknown as boolean,
    ]) {
      expect(() => validateTrpcBatchOptions(bad)).toThrow(RangeError);
    }
  });

  it('merges correlation x-request-id headers across plain records, Headers, and iterables without prototype pollution', () => {
    expect(mergeTrpcCorrelationHeaders(undefined, undefined)).toEqual({});
    expect(mergeTrpcCorrelationHeaders(undefined, 'req-1')).toEqual({
      'x-request-id': 'req-1',
    });

    expect(
      mergeTrpcCorrelationHeaders(
        {'X-Request-Id': 'explicit-1', ignored: undefined},
        'req-fallback',
      ),
    ).toEqual({'X-Request-Id': 'explicit-1'});

    expect(
      mergeTrpcCorrelationHeaders(
        [
          ['X-Request-Id', '   '],
          ['x-tag', 'a'],
          ['x-tag', 'b'],
        ],
        'req-replaced',
      ),
    ).toEqual({
      'x-tag': ['a', 'b'],
      'x-request-id': 'req-replaced',
    });

    const fromWebHeaders = mergeTrpcCorrelationHeaders(
      new Headers({'x-actor': 'alice'}),
      'req-web',
    );
    expect(fromWebHeaders).toEqual({
      'x-actor': 'alice',
      'x-request-id': 'req-web',
    });

    const hostile = JSON.parse(
      '{"__proto__":{"pollutedByClientCore":true},"x-ok":"1"}',
    ) as Record<string, string>;
    const merged = mergeTrpcCorrelationHeaders(hostile, 'req-safe');
    expect(merged['x-ok']).toBe('1');
    expect(merged['x-request-id']).toBe('req-safe');
    expect(
      ({} as Record<string, unknown>).pollutedByClientCore,
    ).toBeUndefined();
  });
});
