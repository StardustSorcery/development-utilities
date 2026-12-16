// @ts-check
import {baseConfig} from '@stardustsorcery/vitest-config/base';
import {defineConfig, mergeConfig} from 'vitest/config';

export default mergeConfig(
  baseConfig,
  defineConfig({
    test: {
      include: ['src/**/*.spec.{ts,tsx}'],
    },
  }),
);
