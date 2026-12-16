import {
  UpstreamError,
  createLogger,
  type LogAttributes,
  type LogRecord,
} from '@stardustsorcery/lib-common';
import {Component, type ErrorInfo, type ReactNode} from 'react';
import type {HydrationOptions, RootOptions} from 'react-dom/client';
import {describe, expect, it} from 'vitest';
import {createReactRootErrorHandlers, logReactError} from '../index.js';

class CheckoutErrorBoundary extends Component<{readonly children?: ReactNode}> {
  static displayName = 'CheckoutErrorBoundary';
  override render(): ReactNode {
    return this.props.children;
  }
}

class UnnamedBoundary extends Component<{readonly children?: ReactNode}> {
  override render(): ReactNode {
    return this.props.children;
  }
}

describe('logReactError & createReactRootErrorHandlers', () => {
  it('normalizes ErrorBoundary exceptions via lib-common in logReactError and omits empty errorInfo fields', () => {
    const records: LogRecord[] = [];
    const logger = createLogger({
      level: 'debug',
      sink: record => {
        records.push(record);
      },
    });

    const error = new UpstreamError('Inventory API 503', {
      cause: new Error('ECONNRESET'),
    });
    const reactErrorInfo: ErrorInfo = {
      componentStack: '\n    at CartSummary\n    at CheckoutPage',
    };

    logReactError(logger, error, reactErrorInfo, {
      feature: 'checkout',
      ignored: undefined,
    });

    expect(records).toHaveLength(1);
    expect(records[0]?.level).toBe('error');
    expect(records[0]?.message).toBe('React component error');
    expect(records[0]?.attributes).toEqual({
      feature: 'checkout',
      componentStack: '\n    at CartSummary\n    at CheckoutPage',
    });
    expect(records[0]?.error).toMatchObject({
      type: 'UpstreamError',
      message: 'Inventory API 503',
      code: 'UPSTREAM_ERROR',
      category: 'UPSTREAM',
      retryable: true,
      cause: {
        type: 'Error',
        message: 'ECONNRESET',
      },
    });

    logReactError(logger, null, {componentStack: null, digest: '   '});
    expect(records[1]?.attributes).toEqual({});
    expect(records[1]?.error).toEqual({
      type: 'NonErrorException',
      message: 'null',
    });

    logReactError(logger, undefined);
    expect(records[2]?.error).toEqual({
      type: 'NonErrorException',
      message: 'undefined',
    });
  });

  it('produces frozen RootOptions / HydrationOptions handlers and extracts ErrorBoundary names without leaking Fiber trees', () => {
    const records: LogRecord[] = [];
    const logger = createLogger({
      level: 'debug',
      sink: record => {
        records.push(record);
      },
    });

    const handlers = createReactRootErrorHandlers(logger, {app: 'storefront'});
    expect(Object.isFrozen(handlers)).toBe(true);

    const rootOptions: RootOptions = handlers;
    const hydrationOptions: HydrationOptions = handlers;
    expect(rootOptions.onUncaughtError).toBe(handlers.onUncaughtError);
    expect(hydrationOptions.onRecoverableError).toBe(
      handlers.onRecoverableError,
    );

    handlers.onUncaughtError(new TypeError('Cannot read property x'), {
      componentStack: '\n    at ProductCard',
    });
    expect(records[0]).toMatchObject({
      level: 'error',
      message: 'Uncaught React error',
      attributes: {
        app: 'storefront',
        componentStack: '\n    at ProductCard',
      },
      error: {
        type: 'TypeError',
        message: 'Cannot read property x',
      },
    });

    const boundaryWithMockFiber = new CheckoutErrorBoundary({});
    const circularFiber: Record<string, unknown> = {tag: 1, hugeTree: true};
    circularFiber.self = circularFiber;
    (
      boundaryWithMockFiber as unknown as Record<string, unknown>
    )._reactInternals = circularFiber;

    rootOptions.onCaughtError?.(new Error('Render crashed'), {
      componentStack: '\n    at PaymentWidget\n    at CheckoutErrorBoundary',
      errorBoundary: boundaryWithMockFiber,
    });

    expect(records[1]).toMatchObject({
      level: 'error',
      message: 'Caught React error',
      attributes: {
        app: 'storefront',
        componentStack: '\n    at PaymentWidget\n    at CheckoutErrorBoundary',
        errorBoundary: 'CheckoutErrorBoundary',
      },
      error: {
        type: 'Error',
        message: 'Render crashed',
      },
    });
    expect(records[1]?.attributes).not.toHaveProperty('_reactInternals');

    const fallbackBoundary = new UnnamedBoundary({});
    handlers.onCaughtError(new Error('Fallback crash'), {
      errorBoundary: fallbackBoundary,
    });
    expect(records[2]?.attributes).toEqual({
      app: 'storefront',
      errorBoundary: 'UnnamedBoundary',
    });

    handlers.onRecoverableError(new Error('Hydration text mismatch'), {
      componentStack: '\n    at PriceTag',
      digest: 'NEXT_HYDRATION_1',
    });
    expect(records[3]).toMatchObject({
      level: 'warn',
      message: 'Recoverable React error',
      attributes: {
        app: 'storefront',
        componentStack: '\n    at PriceTag',
        digest: 'NEXT_HYDRATION_1',
      },
      error: {
        type: 'Error',
        message: 'Hydration text mismatch',
      },
    });
  });

  it('short-circuits disabled log levels without invoking context hooks and resists __proto__ attribute pollution', () => {
    let contextCalls = 0;
    const records: LogRecord[] = [];
    const errorOnlyLogger = createLogger({
      level: 'error',
      context: () => {
        contextCalls += 1;
        return {attributes: {requestId: 'req-1'}};
      },
      sink: record => {
        records.push(record);
      },
    });

    const handlers = createReactRootErrorHandlers(errorOnlyLogger);
    handlers.onRecoverableError(new Error('Ignored warning'), {
      componentStack: '\n    at Footer',
    });
    expect(contextCalls).toBe(0);
    expect(records).toHaveLength(0);

    const silentLogger = createLogger({
      level: 'silent',
      context: () => {
        contextCalls += 1;
        return undefined;
      },
    });
    logReactError(silentLogger, new Error('Suppressed'));
    expect(contextCalls).toBe(0);

    const maliciousAttrs = JSON.parse(
      '{"__proto__":{"pollutedByReactError":"yes"},"view":"cart"}',
    ) as LogAttributes;
    logReactError(
      errorOnlyLogger,
      new Error('Boom'),
      undefined,
      maliciousAttrs,
    );
    expect(
      ({} as Record<string, unknown>).pollutedByReactError,
    ).toBeUndefined();
    expect(records).toHaveLength(1);
    expect(Object.getPrototypeOf(records[0]?.attributes)).toBe(
      Object.prototype,
    );
    expect(records[0]?.attributes.requestId).toBe('req-1');
    expect(records[0]?.attributes.view).toBe('cart');
  });
});
