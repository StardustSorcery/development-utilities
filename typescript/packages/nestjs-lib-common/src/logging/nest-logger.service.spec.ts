import {Logger as NestLogger} from '@nestjs/common';
import {
  UpstreamError,
  createLogger,
  formatLocalConsoleLine,
  toOtelLogRecord,
  type LogRecord,
} from '@stardustsorcery/lib-common';
import vm from 'node:vm';
import {afterEach, describe, expect, it} from 'vitest';
import {NestLoggerService} from '../index.js';

function createRecordingHarness(
  level: 'debug' | 'info' | 'warn' | 'error' | 'silent' = 'debug',
) {
  const records: LogRecord[] = [];
  const logger = createLogger({
    level,
    now: () => 1_700_000_000_000,
    sink: record => {
      records.push(record);
    },
  });
  const service = new NestLoggerService(logger);
  return {records, logger, service};
}

describe('NestLoggerService', () => {
  afterEach(() => {
    NestLogger.overrideLogger(false);
  });

  it('maps all @nestjs/common Logger levels and extracts context without spurious undefined params', () => {
    const {records, service} = createRecordingHarness('debug');
    NestLogger.overrideLogger(service);

    const scoped = new NestLogger('OrderService');
    scoped.verbose('Verbose trace');
    scoped.debug('Debug step');
    scoped.log('Order created');
    scoped.warn('Slow downstream');
    scoped.error('Order failed');
    scoped.fatal('Unrecoverable state');

    expect(records).toHaveLength(6);
    expect(
      records.map(r => ({
        level: r.level,
        message: r.message,
        attributes: r.attributes,
        error: r.error,
      })),
    ).toEqual([
      {
        level: 'debug',
        message: 'Verbose trace',
        attributes: {context: 'OrderService'},
        error: undefined,
      },
      {
        level: 'debug',
        message: 'Debug step',
        attributes: {context: 'OrderService'},
        error: undefined,
      },
      {
        level: 'info',
        message: 'Order created',
        attributes: {context: 'OrderService'},
        error: undefined,
      },
      {
        level: 'warn',
        message: 'Slow downstream',
        attributes: {context: 'OrderService'},
        error: undefined,
      },
      {
        level: 'error',
        message: 'Order failed',
        attributes: {context: 'OrderService'},
        error: undefined,
      },
      {
        level: 'error',
        message: 'Unrecoverable state',
        attributes: {context: 'OrderService'},
        error: undefined,
      },
    ]);
  });

  it('delegates Error, BaseError, and cross-realm Error serialization to lib-common without losing metadata', () => {
    const {records, service} = createRecordingHarness('debug');
    NestLogger.overrideLogger(service);

    const exceptionsLogger = new NestLogger('ExceptionsHandler');
    const upstream = new UpstreamError('Redis 10.0.1.9:6379 ETIMEDOUT', {
      cause: new Error('ETIMEDOUT'),
    });
    exceptionsLogger.error(upstream);

    expect(records[0]).toMatchObject({
      level: 'error',
      message: 'Redis 10.0.1.9:6379 ETIMEDOUT',
      attributes: {context: 'ExceptionsHandler'},
      error: {
        type: 'UpstreamError',
        message: 'Redis 10.0.1.9:6379 ETIMEDOUT',
        code: 'UPSTREAM_ERROR',
        category: 'UPSTREAM',
        retryable: true,
        cause: {
          type: 'Error',
          message: 'ETIMEDOUT',
        },
      },
    });

    const paymentLogger = new NestLogger('PaymentService');
    paymentLogger.error('Charge rejected', new TypeError('Invalid amount'));
    expect(records[1]).toMatchObject({
      level: 'error',
      message: 'Charge rejected',
      attributes: {context: 'PaymentService'},
      error: {
        type: 'TypeError',
        message: 'Invalid amount',
      },
    });

    const emptyMessageError = new RangeError('');
    service.error(emptyMessageError);
    expect(records[2]).toMatchObject({
      level: 'error',
      message: 'RangeError',
      error: {
        type: 'RangeError',
        message: '',
      },
    });

    const crossRealmError = vm.runInNewContext(
      'new SyntaxError("Malformed payload")',
    ) as unknown;
    service.error(crossRealmError, 'VmGateway');
    expect(records[3]).toMatchObject({
      level: 'error',
      message: 'Malformed payload',
      attributes: {context: 'VmGateway'},
      error: {
        type: 'SyntaxError',
        message: 'Malformed payload',
      },
    });
  });

  it('reconstructs genuine Error instances from stack trace strings for OTel exception.* and local multiline stacks', () => {
    const {records, service} = createRecordingHarness('debug');
    NestLogger.overrideLogger(service);

    const stackWithMessage = [
      'UpstreamError: Redis cluster unreachable',
      '    at TaskUseCase.findById (/app/src/task.usecase.ts:42:11)',
      'Caused by: Error: ECONNREFUSED',
      '    at Socket.connect (node:net:1100:16)',
    ].join('\n');

    const filterLogger = new NestLogger('ProblemDetailsExceptionFilter');
    filterLogger.error('Unhandled REST exception (503)', stackWithMessage);

    const record = records[0];
    if (record === undefined) {
      throw new Error('Expected error log record to be emitted');
    }
    expect(record).toMatchObject({
      level: 'error',
      message: 'Unhandled REST exception (503)',
      attributes: {context: 'ProblemDetailsExceptionFilter'},
      error: {
        type: 'UpstreamError',
        message: 'Redis cluster unreachable',
        stack: stackWithMessage,
      },
    });

    const otel = toOtelLogRecord(record);
    expect(otel.attributes).toMatchObject({
      context: 'ProblemDetailsExceptionFilter',
      'exception.type': 'UpstreamError',
      'exception.message': 'Redis cluster unreachable',
      'exception.stacktrace': stackWithMessage,
    });

    const localLine = formatLocalConsoleLine(record);
    expect(localLine).toContain('ERROR Unhandled REST exception (503)');
    expect(localLine).toContain('\nUpstreamError: Redis cluster unreachable\n');
    expect(localLine).toContain('Caused by: Error: ECONNREFUSED');

    // Direct 2-arg stack vs 2-arg context vs metadata + trailing stack vs non-stack 3rd arg
    const typeOnlyStack = 'TypeError\n    at parse (/app/src/parse.ts:5:3)';
    service.error('Parser crashed', typeOnlyStack);
    expect(records[1]).toMatchObject({
      message: 'Parser crashed',
      attributes: {},
      error: {
        type: 'TypeError',
        message: 'Parser crashed',
        stack: typeOnlyStack,
      },
    });

    service.error('Auth token expired', 'AuthGuard');
    expect(records[2]).toMatchObject({
      message: 'Auth token expired',
      attributes: {context: 'AuthGuard'},
    });
    expect(records[2]?.error).toBeUndefined();

    service.error('Job failed', {jobId: 'job-9'}, stackWithMessage);
    expect(records[3]).toMatchObject({
      message: 'Job failed',
      attributes: {jobId: 'job-9'},
      error: {
        type: 'UpstreamError',
        stack: stackWithMessage,
      },
    });

    service.error('Unhandled non-error', 'plain-string-err', 'WorkerContext');
    expect(records[4]).toMatchObject({
      message: 'Unhandled non-error',
      attributes: {
        context: 'WorkerContext',
        stack: 'plain-string-err',
      },
    });
    expect(records[4]?.error).toBeUndefined();
  });

  it('normalizes structured object messages, extra parameters, circular/BigInt values, and guards __proto__', () => {
    const {records, service} = createRecordingHarness('debug');

    service.log(
      {message: 'User authenticated', userId: 'u-42', skipped: undefined},
      'AuthService',
    );
    expect(records[0]).toEqual({
      timestamp: 1_700_000_000_000,
      level: 'info',
      message: 'User authenticated',
      attributes: {
        context: 'AuthService',
        userId: 'u-42',
      },
    });

    service.log({event: 'cache.miss', key: 'task:1'}, 'CacheService');
    expect(records[1]).toEqual({
      timestamp: 1_700_000_000_000,
      level: 'info',
      message: '{"event":"cache.miss","key":"task:1"}',
      attributes: {
        context: 'CacheService',
        event: 'cache.miss',
        key: 'task:1',
      },
    });

    service.log(
      'Batch progress',
      {batchId: 'b-1', extra: 'existing'},
      10,
      true,
      'BatchWorker',
    );
    expect(records[2]).toMatchObject({
      message: 'Batch progress',
      attributes: {
        context: 'BatchWorker',
        batchId: 'b-1',
        extra: 'existing',
        extraParams: [10, true],
      },
    });

    const circular: Record<string, unknown> = {count: 99n};
    circular.self = circular;
    service.warn([circular], 'SerializerTest');
    expect(records[3]).toMatchObject({
      level: 'warn',
      message: '[{"count":"99","self":"[Circular]"}]',
      attributes: {context: 'SerializerTest'},
    });

    const protoPayload = JSON.parse(
      '{"__proto__":{"polluted":true},"safeKey":"ok"}',
    ) as Record<string, unknown>;
    service.log('Proto check', protoPayload, 'SecurityGuard');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(records[4]?.attributes)).toBe(
      Object.prototype,
    );
    expect(
      Object.prototype.hasOwnProperty.call(records[4]?.attributes, '__proto__'),
    ).toBe(true);
    expect(records[4]?.attributes.safeKey).toBe('ok');
  });

  it('short-circuits immediately via logger.isLevelEnabled before evaluating arguments when disabled', () => {
    let clockCalls = 0;
    let contextCalls = 0;
    const records: LogRecord[] = [];
    const logger = createLogger({
      level: 'warn',
      now: () => {
        clockCalls += 1;
        return 1_700_000_000_000;
      },
      context: () => {
        contextCalls += 1;
        return {attributes: {requestId: 'req-1'}};
      },
      sink: record => {
        records.push(record);
      },
    });
    const service = new NestLoggerService(logger);

    const poisonedBag = {};
    Object.defineProperty(poisonedBag, ' secret', {
      enumerable: true,
      get() {
        throw new Error('Must not inspect attributes when level is disabled');
      },
    });

    service.verbose(poisonedBag, 'SkippedCtx');
    service.debug(poisonedBag, 'SkippedCtx');
    service.log(poisonedBag, 'SkippedCtx');

    expect(records).toHaveLength(0);
    expect(clockCalls).toBe(0);
    expect(contextCalls).toBe(0);
  });
});
