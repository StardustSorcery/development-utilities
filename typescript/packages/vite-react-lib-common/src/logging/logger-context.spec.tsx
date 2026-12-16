import {
  NOOP_LOGGER,
  UpstreamError,
  createLogger,
  type LogAttributes,
  type LogRecord,
  type Logger,
} from '@stardustsorcery/lib-common';
import {useState, type ReactElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe, expect, it} from 'vitest';
import {LoggerProvider, useLogger} from '../index.js';

function CaptureLogger({
  bindings,
  onCapture,
}: {
  readonly bindings?: LogAttributes;
  readonly onCapture: (logger: Logger) => void;
}): ReactElement {
  const logger = useLogger(bindings);
  onCapture(logger);
  return <span>ok</span>;
}

function StableInlineBindingsHarness({
  onRender,
}: {
  readonly onRender: (logger: Logger, step: number) => void;
}): null {
  const [step, setStep] = useState(0);
  if (step === 0) {
    setStep(1);
  }
  const inlineBindings: LogAttributes =
    step === 0
      ? {
          b: 2,
          a: 1,
          nested: {y: 'two', x: 'one'},
          omitted: undefined,
        }
      : {
          a: 1,
          b: 2,
          nested: {x: 'one', y: 'two'},
        };
  const logger = useLogger(inlineBindings);
  onRender(logger, step);
  return null;
}

function ChangingBindingsHarness({
  onRender,
}: {
  readonly onRender: (logger: Logger, step: number) => void;
}): null {
  const [step, setStep] = useState(0);
  if (step === 0) {
    setStep(1);
  }
  const logger = useLogger({component: 'Wizard', step});
  onRender(logger, step);
  return null;
}

function BoundErrorHarness({
  error,
  onRender,
}: {
  readonly error: unknown;
  readonly onRender: (logger: Logger) => void;
}): null {
  const [step, setStep] = useState(0);
  if (step === 0) {
    setStep(1);
  }
  const logger = useLogger({component: 'Payment', error});
  onRender(logger);
  return null;
}

describe('LoggerProvider & useLogger', () => {
  it('falls back safely to NOOP_LOGGER when rendered outside LoggerProvider', () => {
    let bareLogger: Logger | undefined;
    let boundLogger: Logger | undefined;

    const html = renderToStaticMarkup(
      <div>
        <CaptureLogger
          onCapture={logger => {
            bareLogger = logger;
          }}
        />
        <CaptureLogger
          bindings={{component: 'OrphanWidget'}}
          onCapture={logger => {
            boundLogger = logger;
          }}
        />
      </div>,
    );

    expect(html).toBe('<div><span>ok</span><span>ok</span></div>');
    expect(bareLogger).toBe(NOOP_LOGGER);
    expect(boundLogger?.level).toBe('silent');
    expect(() => {
      boundLogger?.error('Should be discarded');
    }).not.toThrow();
  });

  it('provides the configured Logger without redundant child allocation for empty bindings and supports nested providers', () => {
    const outerRecords: LogRecord[] = [];
    const innerRecords: LogRecord[] = [];
    const outerLogger = createLogger({
      level: 'debug',
      bindings: {scope: 'outer'},
      sink: record => {
        outerRecords.push(record);
      },
    });
    const innerLogger = createLogger({
      level: 'debug',
      bindings: {scope: 'inner'},
      sink: record => {
        innerRecords.push(record);
      },
    });

    let capturedDirect: Logger | undefined;
    let capturedEmpty: Logger | undefined;
    let capturedUndefinedOnly: Logger | undefined;
    let capturedInner: Logger | undefined;

    renderToStaticMarkup(
      <LoggerProvider logger={outerLogger}>
        <CaptureLogger
          onCapture={logger => {
            capturedDirect = logger;
          }}
        />
        <CaptureLogger
          bindings={{}}
          onCapture={logger => {
            capturedEmpty = logger;
          }}
        />
        <CaptureLogger
          bindings={{unused: undefined}}
          onCapture={logger => {
            capturedUndefinedOnly = logger;
          }}
        />
        <LoggerProvider logger={innerLogger}>
          <CaptureLogger
            bindings={{component: 'Modal'}}
            onCapture={logger => {
              capturedInner = logger;
            }}
          />
        </LoggerProvider>
      </LoggerProvider>,
    );

    expect(capturedDirect).toBe(outerLogger);
    expect(capturedEmpty).toBe(outerLogger);
    expect(capturedUndefinedOnly).toBe(outerLogger);

    capturedDirect?.info('Outer event');
    capturedInner?.info('Inner event');

    expect(outerRecords).toHaveLength(1);
    expect(outerRecords[0]?.attributes).toEqual({scope: 'outer'});
    expect(innerRecords).toHaveLength(1);
    expect(innerRecords[0]?.attributes).toEqual({
      scope: 'inner',
      component: 'Modal',
    });
  });

  it('memoizes child logger reference across re-renders for structurally identical inline bindings and updates when bindings change', () => {
    const rootLogger = createLogger({level: 'debug'});
    const stableCaptures: Logger[] = [];

    renderToStaticMarkup(
      <LoggerProvider logger={rootLogger}>
        <StableInlineBindingsHarness
          onRender={logger => {
            stableCaptures.push(logger);
          }}
        />
      </LoggerProvider>,
    );

    expect(stableCaptures).toHaveLength(2);
    expect(stableCaptures[0]).toBeDefined();
    expect(stableCaptures[0]).not.toBe(rootLogger);
    expect(stableCaptures[1]).toBe(stableCaptures[0]);

    const records: LogRecord[] = [];
    const recordingRoot = createLogger({
      level: 'debug',
      sink: record => {
        records.push(record);
      },
    });
    const dynamicCaptures: Logger[] = [];

    renderToStaticMarkup(
      <LoggerProvider logger={recordingRoot}>
        <ChangingBindingsHarness
          onRender={logger => {
            dynamicCaptures.push(logger);
          }}
        />
      </LoggerProvider>,
    );

    expect(dynamicCaptures).toHaveLength(2);
    expect(dynamicCaptures[0]).not.toBe(dynamicCaptures[1]);
    dynamicCaptures[0]?.info('Step zero');
    dynamicCaptures[1]?.info('Step one');
    expect(records[0]?.attributes).toEqual({component: 'Wizard', step: 0});
    expect(records[1]?.attributes).toEqual({component: 'Wizard', step: 1});
  });

  it('preserves live BaseError metadata in child bindings, allows masking parent error with {error: undefined}, and prevents __proto__ pollution', () => {
    const records: LogRecord[] = [];
    const rootLogger = createLogger({
      level: 'debug',
      sink: record => {
        records.push(record);
      },
    });
    const upstreamErr = new UpstreamError('Gateway timeout', {
      cause: new Error('ETIMEDOUT'),
    });
    const errorCaptures: Logger[] = [];

    renderToStaticMarkup(
      <LoggerProvider logger={rootLogger}>
        <BoundErrorHarness
          error={upstreamErr}
          onRender={logger => {
            errorCaptures.push(logger);
          }}
        />
      </LoggerProvider>,
    );

    expect(errorCaptures).toHaveLength(2);
    expect(errorCaptures[1]).toBe(errorCaptures[0]);
    errorCaptures[0]?.error('Checkout failed');

    expect(records).toHaveLength(1);
    expect(records[0]?.attributes).toEqual({component: 'Payment'});
    expect(records[0]?.error).toMatchObject({
      type: 'UpstreamError',
      message: 'Gateway timeout',
      code: 'UPSTREAM_ERROR',
      category: 'UPSTREAM',
      retryable: true,
      cause: {
        type: 'Error',
        message: 'ETIMEDOUT',
      },
    });

    let clearedLogger: Logger | undefined;
    const parentWithErr = rootLogger.child({error: upstreamErr});
    renderToStaticMarkup(
      <LoggerProvider logger={parentWithErr}>
        <CaptureLogger
          bindings={{error: undefined, component: 'Recovered'}}
          onCapture={logger => {
            clearedLogger = logger;
          }}
        />
      </LoggerProvider>,
    );
    clearedLogger?.info('Recovered cleanly');
    expect(records[1]?.error).toBeUndefined();
    expect(records[1]?.attributes).toEqual({component: 'Recovered'});

    const maliciousBindings = JSON.parse(
      '{"__proto__":{"pollutedByUseLogger":"yes"},"component":"SafeBox"}',
    ) as LogAttributes;
    let safeLogger: Logger | undefined;
    renderToStaticMarkup(
      <LoggerProvider logger={rootLogger}>
        <CaptureLogger
          bindings={maliciousBindings}
          onCapture={logger => {
            safeLogger = logger;
          }}
        />
      </LoggerProvider>,
    );
    safeLogger?.info('Safe log');
    expect(({} as Record<string, unknown>).pollutedByUseLogger).toBeUndefined();
    expect(records[2]?.attributes.component).toBe('SafeBox');
  });
});
