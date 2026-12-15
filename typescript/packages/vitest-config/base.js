// @ts-check
import {defineConfig} from 'vitest/config';

export const baseConfig = defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.spec.ts'],
    passWithNoTests: true,
  },
});

export default baseConfig;
