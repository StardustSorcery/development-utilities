import {describe, expect, it} from 'vitest';
import {
  OTEL_SEVERITY_NUMBER,
  OTEL_SEVERITY_TEXT,
  isActiveLogLevel,
  isLogLevel,
  isLogLevelEnabled,
} from './level.js';
import {
  ACTIVE_LOG_LEVELS,
  LOG_LEVELS,
  type ActiveLogLevel,
  type LogLevel,
} from './types.js';

describe('Log levels & OpenTelemetry severity mapping', () => {
  it('exposes immutable level lists and exact OpenTelemetry SeverityNumber / SeverityText mappings', () => {
    expect(Object.isFrozen(ACTIVE_LOG_LEVELS)).toBe(true);
    expect(Object.isFrozen(LOG_LEVELS)).toBe(true);
    expect(ACTIVE_LOG_LEVELS).toEqual(['debug', 'info', 'warn', 'error']);
    expect(LOG_LEVELS).toEqual(['debug', 'info', 'warn', 'error', 'silent']);

    expect(Object.isFrozen(OTEL_SEVERITY_NUMBER)).toBe(true);
    expect(OTEL_SEVERITY_NUMBER).toEqual({
      debug: 5,
      info: 9,
      warn: 13,
      error: 17,
    });

    expect(Object.isFrozen(OTEL_SEVERITY_TEXT)).toBe(true);
    expect(OTEL_SEVERITY_TEXT).toEqual({
      debug: 'DEBUG',
      info: 'INFO',
      warn: 'WARN',
      error: 'ERROR',
    });
  });

  it('validates ActiveLogLevel and LogLevel via type guards', () => {
    for (const level of ACTIVE_LOG_LEVELS) {
      expect(isActiveLogLevel(level)).toBe(true);
      expect(isLogLevel(level)).toBe(true);
    }

    expect(isActiveLogLevel('silent')).toBe(false);
    expect(isLogLevel('silent')).toBe(true);

    for (const invalid of [
      '',
      'INFO',
      'trace',
      'fatal',
      'verbose',
      null,
      undefined,
      9,
      {},
    ]) {
      expect(isActiveLogLevel(invalid)).toBe(false);
      expect(isLogLevel(invalid)).toBe(false);
    }
  });

  it('evaluates threshold filtering across all levels and throws RangeError on invalid inputs', () => {
    const expectedMatrix: Record<LogLevel, readonly ActiveLogLevel[]> = {
      debug: ['debug', 'info', 'warn', 'error'],
      info: ['info', 'warn', 'error'],
      warn: ['warn', 'error'],
      error: ['error'],
      silent: [],
    };

    for (const threshold of LOG_LEVELS) {
      for (const candidate of ACTIVE_LOG_LEVELS) {
        expect(isLogLevelEnabled(candidate, threshold)).toBe(
          expectedMatrix[threshold].includes(candidate),
        );
      }
    }

    expect(() => isLogLevelEnabled('info', 'invalid' as LogLevel)).toThrow(
      RangeError,
    );
    expect(() => isLogLevelEnabled('silent' as ActiveLogLevel, 'info')).toThrow(
      RangeError,
    );
  });
});
