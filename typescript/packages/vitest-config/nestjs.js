// @ts-check
import {URL, fileURLToPath} from 'node:url';
import swc from 'unplugin-swc';
import {defineConfig, mergeConfig} from 'vitest/config';
import {baseConfig} from './base.js';

const setupReflectMetadataPath = fileURLToPath(
  new URL('./setup-reflect-metadata.js', import.meta.url),
);

export const nestConfig = mergeConfig(
  baseConfig,
  defineConfig({
    test: {
      setupFiles: [setupReflectMetadataPath],
    },
    plugins: [
      swc.vite({
        module: {type: 'es6'},
        jsc: {
          target: 'es2023',
          parser: {
            syntax: 'typescript',
            decorators: true,
          },
          transform: {
            legacyDecorator: true,
            decoratorMetadata: true,
          },
          keepClassNames: true,
        },
      }),
    ],
  }),
);

export default nestConfig;
