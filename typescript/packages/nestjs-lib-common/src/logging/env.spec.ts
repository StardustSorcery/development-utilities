import {describe, expect, it} from 'vitest';
import * as nestjsCommonExports from '../index.js';
import {
  resolveLogLevelFromEnv,
  resolveNodeLoggerEnv,
  resolvePresetFromNodeEnv,
} from '../index.js';

describe('env resolution helpers', () => {
  it('resolves NODE_ENV to local for development/test and fail-safe server otherwise', () => {
    expect(resolvePresetFromNodeEnv('development')).toBe('local');
    expect(resolvePresetFromNodeEnv('test')).toBe('local');
    expect(resolvePresetFromNodeEnv('  DEVELOPMENT  ')).toBe('local');
    expect(resolvePresetFromNodeEnv('Test')).toBe('local');

    expect(resolvePresetFromNodeEnv('production')).toBe('server');
    expect(resolvePresetFromNodeEnv('staging')).toBe('server');
    expect(resolvePresetFromNodeEnv('')).toBe('server');
    expect(resolvePresetFromNodeEnv('   ')).toBe('server');
    expect(resolvePresetFromNodeEnv(undefined)).toBe('server');
    expect(resolvePresetFromNodeEnv('preview')).toBe('server');
  });

  it('resolves LOG_LEVEL case-insensitively with fallback and throws RangeError on invalid values', () => {
    expect(resolveLogLevelFromEnv(undefined)).toBe('info');
    expect(resolveLogLevelFromEnv('')).toBe('info');
    expect(resolveLogLevelFromEnv('   ')).toBe('info');
    expect(resolveLogLevelFromEnv(undefined, 'warn')).toBe('warn');

    expect(resolveLogLevelFromEnv('debug')).toBe('debug');
    expect(resolveLogLevelFromEnv('INFO')).toBe('info');
    expect(resolveLogLevelFromEnv('  Warn  ')).toBe('warn');
    expect(resolveLogLevelFromEnv('ERROR')).toBe('error');
    expect(resolveLogLevelFromEnv('silent')).toBe('silent');

    expect(() => resolveLogLevelFromEnv('verbose')).toThrow(RangeError);
    expect(() => resolveLogLevelFromEnv('trace')).toThrow(RangeError);
    expect(() => {
      Reflect.apply(resolveLogLevelFromEnv, undefined, [undefined, 'invalid']);
    }).toThrow(RangeError);
  });

  it('resolves frozen {level, preset} from a ProcessEnvLike map', () => {
    const devEnv = resolveNodeLoggerEnv({
      NODE_ENV: 'development',
      LOG_LEVEL: 'debug',
    });
    expect(devEnv).toEqual({level: 'debug', preset: 'local'});
    expect(Object.isFrozen(devEnv)).toBe(true);

    const prodEnv = resolveNodeLoggerEnv({
      NODE_ENV: 'production',
    });
    expect(prodEnv).toEqual({level: 'info', preset: 'server'});

    const emptyEnv = resolveNodeLoggerEnv({});
    expect(emptyEnv).toEqual({level: 'info', preset: 'server'});
  });

  it('exports only NestJS logging adapter symbols without re-exporting @stardustsorcery/lib-common', () => {
    expect('LoggingModule' in nestjsCommonExports).toBe(true);
    expect('NestLoggerService' in nestjsCommonExports).toBe(true);
    expect('createNestLogger' in nestjsCommonExports).toBe(true);
    expect('BaseError' in nestjsCommonExports).toBe(false);
    expect('createLogger' in nestjsCommonExports).toBe(false);
    expect('resolveRequestId' in nestjsCommonExports).toBe(false);
  });
});
