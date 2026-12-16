import {createLogger, type LogRecord} from '@stardustsorcery/lib-common';
import {afterEach, describe, expect, it, vi} from 'vitest';
import * as viteReactCommonExports from '../index.js';
import {
  createWebLogger,
  resolveLogLevelFromViteEnv,
  resolveViteLoggerEnv,
  type ViteEnvLike,
} from '../index.js';

describe('@stardustsorcery/vite-react-lib-common exports & Vite env boundary', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('exports only Vite + React logging symbols without re-exporting @stardustsorcery/lib-common', () => {
    expect('createWebLogger' in viteReactCommonExports).toBe(true);
    expect('LoggerProvider' in viteReactCommonExports).toBe(true);
    expect('useLogger' in viteReactCommonExports).toBe(true);
    expect('logReactError' in viteReactCommonExports).toBe(true);
    expect('createReactRootErrorHandlers' in viteReactCommonExports).toBe(true);
    expect('BaseError' in viteReactCommonExports).toBe(false);
    expect('createLogger' in viteReactCommonExports).toBe(false);
    expect('REQUEST_ID_HEADER' in viteReactCommonExports).toBe(false);
  });

  it('resolves log levels from ViteEnvLike (VITE_LOG_LEVEL override, DEV/PROD/MODE fallback, and fail-fast RangeError)', () => {
    expect(
      resolveLogLevelFromViteEnv({
        DEV: true,
        PROD: false,
        MODE: 'development',
      }),
    ).toBe('debug');
    expect(
      resolveLogLevelFromViteEnv({
        DEV: true,
        PROD: false,
        MODE: 'test',
      }),
    ).toBe('debug');
    expect(
      resolveLogLevelFromViteEnv({
        DEV: false,
        PROD: true,
        MODE: 'production',
      }),
    ).toBe('warn');
    expect(resolveLogLevelFromViteEnv({DEV: true, PROD: true})).toBe('warn');
    expect(resolveLogLevelFromViteEnv({DEV: false})).toBe('warn');

    expect(resolveLogLevelFromViteEnv({MODE: 'development'})).toBe('debug');
    expect(resolveLogLevelFromViteEnv({MODE: '  TEST  '})).toBe('debug');
    expect(resolveLogLevelFromViteEnv({MODE: 'production'})).toBe('warn');
    expect(resolveLogLevelFromViteEnv({MODE: 'staging'})).toBe('warn');
    expect(resolveLogLevelFromViteEnv({})).toBe('warn');
    expect(resolveLogLevelFromViteEnv(undefined)).toBe('warn');

    expect(
      resolveLogLevelFromViteEnv({
        DEV: true,
        VITE_LOG_LEVEL: '  ERROR  ',
      }),
    ).toBe('error');
    expect(
      resolveLogLevelFromViteEnv({
        PROD: true,
        VITE_LOG_LEVEL: 'DEBUG',
      }),
    ).toBe('debug');
    expect(resolveLogLevelFromViteEnv({VITE_LOG_LEVEL: 'silent'})).toBe(
      'silent',
    );
    expect(resolveLogLevelFromViteEnv({DEV: true, VITE_LOG_LEVEL: '   '})).toBe(
      'debug',
    );

    expect(() =>
      resolveLogLevelFromViteEnv({VITE_LOG_LEVEL: 'verbose'}),
    ).toThrow(RangeError);
    expect(() =>
      resolveLogLevelFromViteEnv({
        VITE_LOG_LEVEL: 123 as unknown as string,
      }),
    ).toThrow(RangeError);
  });

  it('resolves frozen {level, preset: "web"} via resolveViteLoggerEnv', () => {
    const resolved = resolveViteLoggerEnv({
      DEV: true,
      PROD: false,
      MODE: 'development',
    });
    expect(resolved).toEqual({level: 'debug', preset: 'web'});
    expect(Object.isFrozen(resolved)).toBe(true);
  });

  it('creates a web-preset Logger by default in createWebLogger and respects logger/level/env precedence', () => {
    const customLogger = createLogger({level: 'error'});
    const invalidEnv: ViteEnvLike = {VITE_LOG_LEVEL: 'not-a-level'};

    expect(createWebLogger({logger: customLogger, env: invalidEnv})).toBe(
      customLogger,
    );

    const explicitLevelLogger = createWebLogger({
      level: 'warn',
      env: invalidEnv,
    });
    expect(explicitLevelLogger.level).toBe('warn');

    const infoSpy = vi
      .spyOn(globalThis.console, 'info')
      .mockImplementation(() => {
        // suppress console output
      });
    const defaultWebLogger = createWebLogger({bindings: {app: 'portal'}});
    expect(defaultWebLogger.level).toBe('info');
    defaultWebLogger.info('Bootstrapped', {route: '/home'});
    expect(infoSpy).toHaveBeenCalledTimes(1);
    expect(infoSpy).toHaveBeenCalledWith('Bootstrapped', {
      app: 'portal',
      route: '/home',
    });

    const records: LogRecord[] = [];
    const envDrivenLogger = createWebLogger({
      env: {DEV: true, PROD: false, MODE: 'development'},
      sink: record => {
        records.push(record);
      },
    });
    expect(envDrivenLogger.level).toBe('debug');
    envDrivenLogger.debug('Hydrated island', {island: 'cart'});
    expect(records).toHaveLength(1);
    expect(records[0]?.attributes).toEqual({island: 'cart'});
  });
});
