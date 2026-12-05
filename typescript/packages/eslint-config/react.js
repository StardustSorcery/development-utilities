// @ts-check
import {defineConfig} from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import {baseConfig} from './base.js';

export const reactConfig = defineConfig(
  ...baseConfig,
  {
    languageOptions: {
      globals: globals.browser,
    },
  },
  reactHooks.configs.flat.recommended,
  reactRefresh.configs.vite,
);
