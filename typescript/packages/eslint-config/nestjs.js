// @ts-check
import {defineConfig} from 'eslint/config';
import globals from 'globals';
import {baseConfig} from './base.js';

export const nestConfig = defineConfig(...baseConfig, {
  languageOptions: {
    globals: globals.node,
  },
  rules: {
    '@typescript-eslint/no-extraneous-class': 'off',
  },
});
