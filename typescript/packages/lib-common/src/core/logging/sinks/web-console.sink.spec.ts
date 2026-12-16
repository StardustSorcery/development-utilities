import {describe, expect, it} from 'vitest';
import {ResourceNotFoundError} from '../../errors/standard-errors.js';
import {buildLogRecord} from '../serialize.js';
import type {ConsoleLike} from '../types.js';
import {
  createWebConsoleSink,
  formatWebConsoleArgs,
} from './web-console.sink.js';

const FIXED_EPOCH_MS = Date.parse('2026-12-16T06:20:49.123Z');
const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736';
const SPAN_ID = '00f067aa0ba902b7';

describe('Web frontend console sink', () => {
  it('emits a single message argument when attributes, trace, and error are all empty', () => {
    const args = formatWebConsoleArgs(
      buildLogRecord({
        level: 'info',
        message: 'Hydrated route /dashboard',
        timestamp: FIXED_EPOCH_MS,
      }),
    );

    expect(Object.isFrozen(args)).toBe(true);
    expect(args).toEqual(['Hydrated route /dashboard']);
  });

  it('emits [message, frozenPayload] preserving structured object tree inspection for DevTools', () => {
    const err = new ResourceNotFoundError('Task', 'task-7');
    const args = formatWebConsoleArgs(
      buildLogRecord({
        level: 'error',
        message: 'Query failed',
        timestamp: FIXED_EPOCH_MS,
        attributes: {
          component: 'TaskDetail',
          traceId: TRACE_ID,
          spanId: SPAN_ID,
          error: err,
        },
      }),
    );

    expect(args).toHaveLength(2);
    expect(args[0]).toBe('Query failed');
    const payload = args[1];
    expect(Object.isFrozen(payload)).toBe(true);
    expect(payload).toMatchObject({
      component: 'TaskDetail',
      traceId: TRACE_ID,
      spanId: SPAN_ID,
      error: {
        type: 'ResourceNotFoundError',
        code: 'RESOURCE_NOT_FOUND',
        category: 'NOT_FOUND',
      },
    });
  });

  it('invokes browser ConsoleLike methods with receiver this-binding and falls back to console.log', () => {
    const captured: {readonly method: string; readonly args: unknown[]}[] = [];
    const browserConsole: ConsoleLike = {
      debug(this: unknown, ...args: unknown[]) {
        if (this !== browserConsole) {
          throw new TypeError('Illegal invocation');
        }
        captured.push({method: 'debug', args});
      },
      log(this: unknown, ...args: unknown[]) {
        if (this !== browserConsole) {
          throw new TypeError('Illegal invocation');
        }
        captured.push({method: 'log', args});
      },
    };

    const sink = createWebConsoleSink({console: browserConsole});

    sink(
      buildLogRecord({
        level: 'debug',
        message: 'Mount complete',
        timestamp: FIXED_EPOCH_MS,
      }),
    );
    sink(
      buildLogRecord({
        level: 'warn',
        message: 'Slow render',
        timestamp: FIXED_EPOCH_MS,
        attributes: {durationMs: 48},
      }),
    );

    expect(captured).toEqual([
      {method: 'debug', args: ['Mount complete']},
      {method: 'log', args: ['Slow render', {durationMs: 48}]},
    ]);
  });
});
