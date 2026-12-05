// @ts-check
import {defineConfig} from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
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
);
