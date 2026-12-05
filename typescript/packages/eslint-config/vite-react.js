// @ts-check
import {defineConfig} from 'eslint/config';
import reactRefresh from 'eslint-plugin-react-refresh';
import {reactConfig} from './react.js';

export const viteReactConfig = defineConfig(
  ...reactConfig,
  reactRefresh.configs.vite,
);
