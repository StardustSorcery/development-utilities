// @ts-check
import {defineViteReactConfig} from '@stardustsorcery/vite-config/vite-react';

export default defineViteReactConfig({
  devProxy: {
    '/trpc': process.env.VITE_DEV_API_TARGET ?? 'http://127.0.0.1:3000',
    '/api': process.env.VITE_DEV_API_TARGET ?? 'http://127.0.0.1:3000',
  },
});
