import vm from 'node:vm';
import {describe, expect, it} from 'vitest';
import {ConflictError, UpstreamError} from '../errors/standard-errors.js';
import {
  buildLogRecord,
  formatSerializedErrorStack,
  freezeLogResource,
  isValidSpanId,
  isValidTraceFlags,
  isValidTraceId,
  normalizeLogAttributes,
  serializeError,
} from './serialize.js';

class UnnamedCustomError extends Error {}

describe('Error serialization, W3C trace validation, & DRY record building', () => {
  it('serializes Error, BaseError, ErrnoException, cross-realm errors, and non-Error values safely', () => {
    const upstream = new UpstreamError('Redis 10.0.0.5:6379 ECONNREFUSED', {
      cause: Object.assign(new Error('connect ECONNREFUSED'), {
        code: 'ECONNREFUSED',
      }),
    });

    const serializedBase = serializeError(upstream);
    expect(Object.isFrozen(serializedBase)).toBe(true);
    expect(serializedBase).toMatchObject({
      type: 'UpstreamError',
      message: 'Redis 10.0.0.5:6379 ECONNREFUSED',
      code: 'UPSTREAM_ERROR',
      category: 'UPSTREAM',
      retryable: true,
      cause: {
        type: 'Error',
        message: 'connect ECONNREFUSED',
        code: 'ECONNREFUSED',
      },
    });
    expect(typeof serializedBase.stack).toBe('string');

    const subclassErr = new UnnamedCustomError('Derived without override name');
    expect(serializeError(subclassErr).type).toBe('UnnamedCustomError');

    const crossRealmErr: unknown = vm.runInNewContext(
      `new TypeError('vm type mismatch')`,
    );
    expect(serializeError(crossRealmErr)).toMatchObject({
      type: 'TypeError',
      message: 'vm type mismatch',
    });

    const errorRecord = Error as unknown as {isError?: unknown};
    const originalIsError = errorRecord.isError;
    errorRecord.isError = undefined;
    try {
      expect(serializeError(crossRealmErr)).toMatchObject({
        type: 'TypeError',
        message: 'vm type mismatch',
      });
    } finally {
      errorRecord.isError = originalIsError;
    }

    expect(serializeError('thrown-string')).toEqual({
      type: 'NonErrorException',
      message: 'thrown-string',
    });
    expect(serializeError(404)).toEqual({
      type: 'NonErrorException',
      message: '404',
    });
    expect(serializeError(null)).toEqual({
      type: 'NonErrorException',
      message: 'null',
    });
    expect(
      serializeError({
        name: 'WorkerFault',
        message: 'sandbox crashed',
        code: 'E_SANDBOX',
      }),
    ).toEqual({
      type: 'WorkerFault',
      message: 'sandbox crashed',
      code: 'E_SANDBOX',
    });

    const circularPlain: Record<string, unknown> = {reason: 'bad'};
    circularPlain.self = circularPlain;
    expect(serializeError(circularPlain)).toEqual({
      type: 'NonErrorException',
      message: '{"reason":"bad","self":"[Circular]"}',
    });
  });

  it('bounds Error.cause depth to 5, guards causal cycles, and formats multi-cause stacktraces', () => {
    let chain = new Error('level-7');
    for (let i = 6; i >= 0; i -= 1) {
      chain = new Error(`level-${i}`, {cause: chain});
    }

    const serializedChain = serializeError(chain);
    let depth = 0;
    let cursor = serializedChain.cause;
    while (cursor !== undefined) {
      depth += 1;
      cursor = cursor.cause;
    }
    expect(depth).toBe(5);

    const cycleA = new Error('cycle-A');
    const cycleB = new Error('cycle-B', {cause: cycleA});
    cycleA.cause = cycleB;

    const serializedCycle = serializeError(cycleA);
    expect(serializedCycle.message).toBe('cycle-A');
    expect(serializedCycle.cause?.message).toBe('cycle-B');
    expect(serializedCycle.cause?.cause).toBeUndefined();

    const formatted = formatSerializedErrorStack({
      type: 'ConflictError',
      message: 'Duplicate key',
      cause: {
        type: 'DatabaseError',
        message: 'unique_violation',
      },
    });
    expect(formatted).toBe(
      'ConflictError: Duplicate key\nCaused by: DatabaseError: unique_violation',
    );
  });

  it('validates W3C Trace Context traceId, spanId, and traceFlags strictly', () => {
    expect(isValidTraceId('4bf92f3577b34da6a3ce929d0e0e4736')).toBe(true);
    expect(isValidTraceId('00000000000000000000000000000000')).toBe(false);
    expect(isValidTraceId('4BF92F3577B34DA6A3CE929D0E0E4736')).toBe(false);
    expect(isValidTraceId('4bf92f3577b34da6')).toBe(false);
    expect(isValidTraceId('zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz')).toBe(false);

    expect(isValidSpanId('00f067aa0ba902b7')).toBe(true);
    expect(isValidSpanId('0000000000000000')).toBe(false);
    expect(isValidSpanId('00F067AA0BA902B7')).toBe(false);
    expect(isValidSpanId('00f067aa')).toBe(false);

    expect(isValidTraceFlags(0)).toBe(true);
    expect(isValidTraceFlags(1)).toBe(true);
    expect(isValidTraceFlags(255)).toBe(true);
    expect(isValidTraceFlags(-1)).toBe(false);
    expect(isValidTraceFlags(256)).toBe(false);
    expect(isValidTraceFlags(1.5)).toBe(false);
    expect(isValidTraceFlags(Number.NaN)).toBe(false);
  });

  it('normalizes BigInt, non-finite numbers, Dates, circular references, and shared DAG nodes without throwing', () => {
    const sharedTag = {team: 'platform'};
    const circular: Record<string, unknown> = {name: 'loop'};
    circular.self = circular;

    function namedHelper(): void {
      // helper for function serialization check
    }

    let deepNested: Record<string, unknown> = {leaf: 'too-deep'};
    for (let i = 0; i < 9; i += 1) {
      deepNested = {child: deepNested};
    }

    const normalized = normalizeLogAttributes({
      omitted: undefined,
      big: 9007199254740993n,
      nanVal: Number.NaN,
      infVal: Number.POSITIVE_INFINITY,
      negInfVal: Number.NEGATIVE_INFINITY,
      validDate: new Date('2026-12-16T06:20:49.123Z'),
      invalidDate: new Date('not-a-date'),
      sym: Symbol.for('audit'),
      fn: namedHelper,
      anonFn: (
        () => () =>
          undefined
      )(),
      regex: /^task-\d+$/i,
      list: [1, undefined, 2n],
      setVal: new Set(['a', 3n]),
      mapVal: new Map<string, unknown>([
        ['kept', 42],
        ['dropped', undefined],
      ]),
      nestedErr: new ConflictError('Already exists'),
      firstRef: sharedTag,
      secondRef: sharedTag,
      cycle: circular,
      deep: deepNested,
    });

    expect(Object.isFrozen(normalized)).toBe(true);
    expect('omitted' in normalized).toBe(false);
    expect(normalized.big).toBe('9007199254740993');
    expect(normalized.nanVal).toBe('NaN');
    expect(normalized.infVal).toBe('Infinity');
    expect(normalized.negInfVal).toBe('-Infinity');
    expect(normalized.validDate).toBe('2026-12-16T06:20:49.123Z');
    expect(normalized.invalidDate).toBe('Invalid Date');
    expect(normalized.sym).toBe('Symbol(audit)');
    expect(normalized.fn).toBe('[Function: namedHelper]');
    expect(normalized.anonFn).toBe('[Function (anonymous)]');
    expect(JSON.stringify(normalized.deep)).toContain('"[MaxDepth]"');
    expect(normalized.regex).toBe('/^task-\\d+$/i');
    expect(normalized.list).toEqual([1, null, '2']);
    expect(normalized.setVal).toEqual(['a', '3']);
    expect(normalized.mapVal).toEqual({kept: 42});
    expect(normalized.nestedErr).toMatchObject({
      type: 'ConflictError',
      code: 'CONFLICT',
    });
    expect(normalized.firstRef).toEqual({team: 'platform'});
    expect(normalized.secondRef).toEqual({team: 'platform'});
    expect(normalized.cycle).toEqual({name: 'loop', self: '[Circular]'});
    expect(() => JSON.stringify(normalized)).not.toThrow();

    // O(1) idempotent short-circuit on already-normalized attributes
    expect(normalizeLogAttributes(normalized)).toBe(normalized);

    // __proto__ own-key safety against prototype setter invocation / pollution
    const untrustedProto = JSON.parse(
      '{"__proto__":{"polluted":true},"nested":{"__proto__":{"deepPolluted":true}}}',
    ) as Record<string, unknown>;
    const protoRecord = buildLogRecord({
      level: 'info',
      message: 'untrusted json payload',
      attributes: untrustedProto,
    });
    expect('polluted' in ({} as Record<string, unknown>)).toBe(false);
    expect('deepPolluted' in ({} as Record<string, unknown>)).toBe(false);
    expect(Object.getPrototypeOf(protoRecord.attributes)).toBe(
      Object.prototype,
    );
    expect(
      Object.prototype.hasOwnProperty.call(protoRecord.attributes, '__proto__'),
    ).toBe(true);
    expect(
      Object.getOwnPropertyDescriptor(protoRecord.attributes, '__proto__')
        ?.value,
    ).toEqual({polluted: true});
  });

  it('merges context < bindings < attributes, extracts error, and promotes only valid W3C trace fields', () => {
    const validTrace = '4bf92f3577b34da6a3ce929d0e0e4736';
    const validSpan = '00f067aa0ba902b7';
    const overrideSpan = '1111222233334444';
    const err = new ConflictError('Task conflict', {code: 'TASK_CONFLICT'});

    const record = buildLogRecord({
      level: 'error',
      message: 'Failed to create task',
      timestamp: 1_765_866_049_123,
      context: {
        attributes: {
          requestId: 'req-ctx',
          source: 'context',
          overriddenByBinding: 'ctx',
        },
        trace: {
          traceId: validTrace,
          spanId: validSpan,
          traceFlags: 1,
        },
      },
      bindings: {
        overriddenByBinding: 'binding',
        overriddenByCall: 'binding',
      },
      attributes: {
        overriddenByCall: 'call',
        spanId: overrideSpan,
        traceId: 'not-a-valid-w3c-trace-id',
        error: err,
      },
      resource: {
        'service.name': 'example-api',
        tags: ['v1', 'canary'],
      },
    });

    expect(Object.isFrozen(record)).toBe(true);
    expect(record.timestamp).toBe(1_765_866_049_123);
    expect(record.traceId).toBe(validTrace);
    expect(record.spanId).toBe(overrideSpan);
    expect(record.traceFlags).toBe(1);
    expect(record.attributes).toEqual({
      requestId: 'req-ctx',
      source: 'context',
      overriddenByBinding: 'binding',
      overriddenByCall: 'call',
      traceId: 'not-a-valid-w3c-trace-id',
    });
    expect('error' in record.attributes).toBe(false);
    expect('spanId' in record.attributes).toBe(false);
    expect(record.error).toMatchObject({
      type: 'ConflictError',
      message: 'Task conflict',
      code: 'TASK_CONFLICT',
      category: 'CONFLICT',
      retryable: false,
    });
    expect(Object.isFrozen(record.resource)).toBe(true);
    expect(Object.isFrozen(record.resource?.tags)).toBe(true);
    expect(freezeLogResource(record.resource)).toBe(record.resource);
  });
});
