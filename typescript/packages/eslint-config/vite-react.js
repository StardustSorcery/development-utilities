// @ts-check
import {defineConfig} from 'eslint/config';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import {reactConfig} from './react.js';

export const viteReactConfig = defineConfig(
  {
    ignores: ['.vite/**'],
  },
  ...reactConfig,
  reactRefresh.configs.vite,
  {
    files: [
      '*.config.{js,mjs,cjs,ts,mts,cts}',
      'vite.config.*',
      'vitest.config.*',
    ],
    languageOptions: {
      globals: globals.node,
    },
  },
);
