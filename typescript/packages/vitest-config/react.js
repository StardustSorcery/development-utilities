// @ts-check
import {URL, fileURLToPath} from 'node:url';
import react from '@vitejs/plugin-react';
import {defineConfig} from 'vitest/config';

const setupReactPath = fileURLToPath(
  new URL('./setup-react.js', import.meta.url),
);

export const reactConfig = defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.spec.{ts,tsx}'],
    passWithNoTests: true,
    setupFiles: [setupReactPath],
  },
});

export default reactConfig;
