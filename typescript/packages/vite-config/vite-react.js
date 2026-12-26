// @ts-check
import {URL} from 'node:url';
import react from '@vitejs/plugin-react';
import {defineConfig, mergeConfig} from 'vite';

/**
 * @typedef {import('vite').ProxyOptions} ProxyOptions
 * @typedef {import('vite').PluginOption} PluginOption
 * @typedef {import('vite').UserConfig} UserConfig
 * @typedef {Parameters<typeof react>[0]} ReactPluginOptions
 */

/**
 * @typedef {object} ViteReactPresetOptions
 * @property {number} [port] - Dev/preview server port (default: 5173).
 * @property {string} [base] - Public base path (default: '/').
 * @property {Readonly<Record<string, string | ProxyOptions>>} [devProxy] - Dev & preview reverse proxy map (e.g. `{ '/trpc': 'http://127.0.0.1:3000' }`).
 * @property {ReactPluginOptions} [react] - Options forwarded to `@vitejs/plugin-react`.
 * @property {readonly PluginOption[]} [plugins] - Additional Vite plugins appended after `@vitejs/plugin-react`.
 * @property {UserConfig} [overrides] - Additional Vite UserConfig merged via `mergeConfig`.
 */

const ALLOWED_PROXY_PROTOCOLS = new Set(['http:', 'https:', 'ws:', 'wss:']);

/**
 * @param {string} prefix
 * @param {string} target
 * @returns {string}
 */
function validateProxyTargetUrl(prefix, target) {
  const trimmed = target.trim();
  if (trimmed === '') {
    throw new RangeError(
      `Invalid Vite devProxy target for "${prefix}": target URL must not be empty.`,
    );
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new RangeError(
      `Invalid Vite devProxy target for "${prefix}": "${trimmed}" is not a valid URL.`,
    );
  }
  if (!ALLOWED_PROXY_PROTOCOLS.has(parsed.protocol)) {
    throw new RangeError(
      `Invalid Vite devProxy target for "${prefix}": unsupported protocol "${parsed.protocol}".`,
    );
  }
  return trimmed;
}

/**
 * @param {Readonly<Record<string, string | ProxyOptions>>} devProxy
 * @returns {Record<string, ProxyOptions>}
 */
function buildValidatedProxyMap(devProxy) {
  /** @type {Record<string, ProxyOptions>} */
  const resolved = {};

  for (const [prefix, entry] of Object.entries(devProxy)) {
    if (!prefix.startsWith('/') || prefix.trim() !== prefix) {
      throw new RangeError(
        `Invalid Vite devProxy path prefix "${prefix}": expected a leading "/" without surrounding whitespace.`,
      );
    }
    if (typeof entry === 'string') {
      const validatedTarget = validateProxyTargetUrl(prefix, entry);
      resolved[prefix] = {
        target: validatedTarget,
        changeOrigin: true,
      };
    } else {
      if (typeof entry.target === 'string') {
        const validatedTarget = validateProxyTargetUrl(prefix, entry.target);
        resolved[prefix] = {
          ...entry,
          target: validatedTarget,
        };
      } else {
        resolved[prefix] = {...entry};
      }
    }
  }

  return resolved;
}

/**
 * Creates an idiomatic StardustSorcery Vite + React SPA configuration.
 *
 * @param {ViteReactPresetOptions} [options]
 * @returns {UserConfig}
 */
export function defineViteReactConfig(options = {}) {
  const proxy =
    options.devProxy !== undefined
      ? buildValidatedProxyMap(options.devProxy)
      : undefined;

  /** @type {UserConfig} */
  const preset = defineConfig({
    ...(options.base !== undefined ? {base: options.base} : {}),
    envPrefix: ['VITE_'],
    plugins: [react(options.react), ...(options.plugins ?? [])],
    ...(options.port !== undefined || proxy !== undefined
      ? {
          server: {
            ...(options.port !== undefined ? {port: options.port} : {}),
            ...(proxy !== undefined ? {proxy: {...proxy}} : {}),
          },
          preview: {
            ...(options.port !== undefined ? {port: options.port} : {}),
            ...(proxy !== undefined ? {proxy: {...proxy}} : {}),
          },
        }
      : {}),
    build: {
      target: 'es2023',
      outDir: 'dist',
      sourcemap: true,
      emptyOutDir: true,
    },
  });

  return options.overrides !== undefined
    ? mergeConfig(preset, options.overrides)
    : preset;
}

export const viteReactConfig = defineViteReactConfig();

export default viteReactConfig;
