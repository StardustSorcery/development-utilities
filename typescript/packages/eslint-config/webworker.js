// @ts-check
import {defineConfig} from 'eslint/config';
import globals from 'globals';
import {baseConfig} from './base.js';

export const webworkerConfig = defineConfig(...baseConfig, {
  languageOptions: {
    globals: {
      ...globals.worker,
      ...globals.serviceworker,
    },
  },
});
