// @ts-check
import {describe, expect, it} from 'vitest';
import defaultViteReactConfig, {
  defineViteReactConfig,
  viteReactConfig,
} from './vite-react.js';

describe('defineViteReactConfig & viteReactConfig', () => {
  it('exports default and named viteReactConfig with standard SPA defaults', () => {
    expect(defaultViteReactConfig).toBe(viteReactConfig);
    expect(viteReactConfig.envPrefix).toEqual(['VITE_']);
    expect(viteReactConfig.build).toEqual({
      target: 'es2023',
      outDir: 'dist',
      sourcemap: true,
      emptyOutDir: true,
    });
    expect(Array.isArray(viteReactConfig.plugins)).toBe(true);
    expect((viteReactConfig.plugins ?? []).length).toBeGreaterThan(0);
    expect(viteReactConfig.server).toBeUndefined();
    expect(viteReactConfig.preview).toBeUndefined();
  });

  it('applies base, port, and additional plugins', () => {
    /** @type {import('vite').Plugin} */
    const customPlugin = {name: 'custom-test-plugin'};
    const config = defineViteReactConfig({
      base: '/app/',
      port: 4173,
      plugins: [customPlugin],
    });

    expect(config.base).toBe('/app/');
    expect(config.server).toEqual({port: 4173});
    expect(config.preview).toEqual({port: 4173});
    expect(config.plugins).toContain(customPlugin);
  });

  it('builds validated server.proxy and preview.proxy maps for string and ProxyOptions entries', () => {
    const config = defineViteReactConfig({
      port: 5173,
      devProxy: {
        '/trpc': '  http://127.0.0.1:3000  ',
        '/__/auth': {
          target: 'http://127.0.0.1:9099',
          changeOrigin: false,
          ws: true,
        },
      },
    });

    const expectedProxy = {
      '/trpc': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
      '/__/auth': {
        target: 'http://127.0.0.1:9099',
        changeOrigin: false,
        ws: true,
      },
    };

    expect(config.server?.port).toBe(5173);
    expect(config.preview?.port).toBe(5173);
    expect(config.server?.proxy).toEqual(expectedProxy);
    expect(config.preview?.proxy).toEqual(expectedProxy);
    expect(config.server?.proxy).not.toBe(config.preview?.proxy);
  });

  it('throws RangeError fail-fast on invalid devProxy prefixes or target URLs', () => {
    expect(() =>
      defineViteReactConfig({
        devProxy: {
          trpc: 'http://127.0.0.1:3000',
        },
      }),
    ).toThrow(RangeError);

    expect(() =>
      defineViteReactConfig({
        devProxy: {
          '': 'http://127.0.0.1:3000',
        },
      }),
    ).toThrow(RangeError);

    expect(() =>
      defineViteReactConfig({
        devProxy: {
          ' /trpc': 'http://127.0.0.1:3000',
        },
      }),
    ).toThrow(RangeError);

    expect(() =>
      defineViteReactConfig({
        devProxy: {
          '/trpc ': 'http://127.0.0.1:3000',
        },
      }),
    ).toThrow(RangeError);

    expect(() =>
      defineViteReactConfig({
        devProxy: {
          '/trpc': '   ',
        },
      }),
    ).toThrow(RangeError);

    expect(() =>
      defineViteReactConfig({
        devProxy: {
          '/trpc': 'not-a-valid-url',
        },
      }),
    ).toThrow(RangeError);

    expect(() =>
      defineViteReactConfig({
        devProxy: {
          '/trpc': 'ftp://127.0.0.1:3000',
        },
      }),
    ).toThrow(RangeError);

    expect(() =>
      defineViteReactConfig({
        devProxy: {
          '/trpc': {
            target: 'http://',
          },
        },
      }),
    ).toThrow(RangeError);
  });

  it('deep-merges overrides via Vite mergeConfig', () => {
    const config = defineViteReactConfig({
      port: 5173,
      overrides: {
        build: {
          outDir: 'build-out',
        },
        server: {
          strictPort: true,
        },
      },
    });

    expect(config.build).toEqual({
      target: 'es2023',
      outDir: 'build-out',
      sourcemap: true,
      emptyOutDir: true,
    });
    expect(config.server).toMatchObject({
      port: 5173,
      strictPort: true,
    });
  });

  it('exposes identical exports across root, ./react, and ./vite-react subpaths', async () => {
    const rootMod = await import('@stardustsorcery/vite-config');
    const reactMod = await import('@stardustsorcery/vite-config/react');
    const viteReactMod =
      await import('@stardustsorcery/vite-config/vite-react');

    expect(rootMod.default).toBe(viteReactConfig);
    expect(rootMod.viteReactConfig).toBe(viteReactConfig);
    expect(rootMod.defineViteReactConfig).toBe(defineViteReactConfig);
    expect(reactMod.default).toBe(viteReactConfig);
    expect(reactMod.viteReactConfig).toBe(viteReactConfig);
    expect(reactMod.defineViteReactConfig).toBe(defineViteReactConfig);
    expect(viteReactMod.default).toBe(viteReactConfig);
    expect(viteReactMod.viteReactConfig).toBe(viteReactConfig);
    expect(viteReactMod.defineViteReactConfig).toBe(defineViteReactConfig);
  });
});
