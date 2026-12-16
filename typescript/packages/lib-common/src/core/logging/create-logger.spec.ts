import {describe, expect, it, vi} from 'vitest';
import {
  NOOP_LOGGER,
  UpstreamError,
  createLogger,
  noopSink,
  type LogContext,
  type LogLevel,
  type LogPreset,
  type LogRecord,
} from '../../index.js';

const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736';
const SPAN_ID = '00f067aa0ba902b7';

describe('createLogger, presets, child() bindings, & NOOP_LOGGER', () => {
  it('short-circuits disabled log levels before calling now(), context(), or sink()', () => {
    const now = vi.fn(() => 1_765_866_049_123);
    const context = vi.fn((): LogContext => ({attributes: {requestId: 'r-1'}}));
    const sink = vi.fn();

    const logger = createLogger({
      level: 'warn',
      sink,
      now,
      context,
    });

    expect(Object.isFrozen(logger)).toBe(true);
    expect(logger.level).toBe('warn');
    expect(logger.isLevelEnabled('debug')).toBe(false);
    expect(logger.isLevelEnabled('info')).toBe(false);
    expect(logger.isLevelEnabled('warn')).toBe(true);
    expect(logger.isLevelEnabled('error')).toBe(true);

    logger.debug('Ignored debug', {heavy: 123n});
    logger.info('Ignored info', {error: new Error('not serialized')});

    expect(now).not.toHaveBeenCalled();
    expect(context).not.toHaveBeenCalled();
    expect(sink).not.toHaveBeenCalled();

    logger.warn('Disk usage high', {percent: 91});
    expect(now).toHaveBeenCalledTimes(1);
    expect(context).toHaveBeenCalledTimes(1);
    expect(sink).toHaveBeenCalledTimes(1);
    expect(sink.mock.calls[0]?.[0]).toMatchObject({
      timestamp: 1_765_866_049_123,
      level: 'warn',
      message: 'Disk usage high',
      attributes: {
        requestId: 'r-1',
        percent: 91,
      },
    });
  });

  it('preserves child() immutability and merges dynamic context < child bindings < call attributes', () => {
    const records: LogRecord[] = [];
    let activeContext: LogContext | undefined = {
      attributes: {requestId: 'req-ambient-1', env: 'ctx'},
      trace: {traceId: TRACE_ID, spanId: SPAN_ID, traceFlags: 1},
    };

    const mutableInitial: Record<string, unknown> = {
      service: 'orders',
      env: 'root',
    };
    const rootLogger = createLogger({
      level: 'debug',
      sink: rec => {
        records.push(rec);
      },
      bindings: mutableInitial,
      resource: {'service.name': 'orders-api'},
      context: () => activeContext,
      now: () => 1_700_000_000_000,
    });
    mutableInitial.service = 'mutated-externally';

    const childBindings: Record<string, unknown> = {
      module: 'checkout',
      env: 'child',
    };
    const childLogger = rootLogger.child(childBindings);
    childBindings.module = 'mutated-child';

    const siblingLogger = rootLogger.child({module: 'inventory'});

    rootLogger.info('Root event');
    childLogger.error('Checkout failed', {
      env: 'call',
      attempt: 2,
      error: new UpstreamError('Stripe timeout'),
    });

    activeContext = undefined;
    siblingLogger.debug('Inventory synced');

    expect(records).toHaveLength(3);

    expect(records[0]).toMatchObject({
      level: 'info',
      message: 'Root event',
      traceId: TRACE_ID,
      spanId: SPAN_ID,
      traceFlags: 1,
      resource: {'service.name': 'orders-api'},
      attributes: {
        requestId: 'req-ambient-1',
        service: 'orders',
        env: 'root',
      },
    });

    expect(records[1]).toMatchObject({
      level: 'error',
      message: 'Checkout failed',
      traceId: TRACE_ID,
      spanId: SPAN_ID,
      resource: {'service.name': 'orders-api'},
      attributes: {
        requestId: 'req-ambient-1',
        service: 'orders',
        module: 'checkout',
        env: 'call',
        attempt: 2,
      },
      error: {
        type: 'UpstreamError',
        code: 'UPSTREAM_ERROR',
        category: 'UPSTREAM',
        retryable: true,
      },
    });

    expect(records[2]).toMatchObject({
      level: 'debug',
      message: 'Inventory synced',
      attributes: {
        service: 'orders',
        module: 'inventory',
        env: 'root',
      },
    });
    expect(records[2]?.traceId).toBeUndefined();
  });

  it('supports server (default), local, and web presets cleanly via globalThis.console', () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {
      // suppress test stdout
    });
    try {
      const serverLogger = createLogger({
        now: () => Date.parse('2026-12-16T06:20:49.123Z'),
        resource: {'service.name': 'api'},
      });
      serverLogger.info('Server ready', {port: 3000});

      const localLogger = createLogger({
        preset: 'local',
        now: () => Date.parse('2026-12-16T06:20:49.123Z'),
      });
      localLogger.info('Local ready', {port: 3000});

      const webLogger = createLogger({preset: 'web'});
      webLogger.info('Web ready', {route: '/'});

      expect(infoSpy).toHaveBeenCalledTimes(3);

      const serverJson = JSON.parse(
        String(infoSpy.mock.calls[0]?.[0]),
      ) as Record<string, unknown>;
      expect(serverJson).toMatchObject({
        timestamp: '2026-12-16T06:20:49.123Z',
        severityNumber: 9,
        severityText: 'INFO',
        body: 'Server ready',
        attributes: {port: 3000},
        resource: {'service.name': 'api'},
      });

      expect(infoSpy.mock.calls[1]?.[0]).toBe(
        '2026-12-16T06:20:49.123Z INFO  Local ready {"port":3000}',
      );

      expect(infoSpy.mock.calls[2]).toEqual(['Web ready', {route: '/'}]);
    } finally {
      infoSpy.mockRestore();
    }
  });

  it('throws RangeError on invalid level or preset and provides a silent frozen NOOP_LOGGER', () => {
    expect(() => createLogger({level: 'trace' as LogLevel})).toThrow(
      RangeError,
    );
    expect(() => createLogger({preset: 'cloud' as LogPreset})).toThrow(
      RangeError,
    );

    expect(Object.isFrozen(NOOP_LOGGER)).toBe(true);
    expect(NOOP_LOGGER.level).toBe('silent');
    expect(NOOP_LOGGER.isLevelEnabled('error')).toBe(false);

    expect(() => {
      noopSink({
        timestamp: 0,
        level: 'info',
        message: 'discarded',
        attributes: {},
      });
      NOOP_LOGGER.debug('no-op');
      NOOP_LOGGER.info('no-op');
      NOOP_LOGGER.warn('no-op');
      NOOP_LOGGER.error('no-op', {error: new Error('ignored')});
      NOOP_LOGGER.child({component: 'x'}).error('still silent');
    }).not.toThrow();
  });
});
