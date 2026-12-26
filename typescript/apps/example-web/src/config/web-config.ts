import {createRuntimeConfigContext} from '@stardustsorcery/vite-react-lib-appcore';
import {z} from 'zod';

export const appProfileSchema = z.enum(['local', 'dev', 'staging', 'prod']);
export type AppProfile = z.output<typeof appProfileSchema>;

/**
 * Standard Schema v1 (Zod v4) runtime configuration schema for `@stardustsorcery/example-web`.
 * Validated at startup via `loadWebRuntimeConfig` (`/config.json` + `import.meta.env` fallback)
 * or zero-network pre-built static mode (`url: false`).
 */
export const webConfigSchema = z.object({
  VITE_APP_PROFILE: appProfileSchema.default('local'),
  VITE_APP_TITLE: z
    .string()
    .trim()
    .min(1)
    .default('StardustSorcery Task Console'),
  VITE_API_BASE_URL: z.string().trim().min(1).default('/trpc'),
  VITE_DEFAULT_ACTOR_ID: z.string().trim().min(1).optional(),
});

export type WebConfig = z.output<typeof webConfigSchema>;

export const {RuntimeConfigProvider, useRuntimeConfig} =
  createRuntimeConfigContext<WebConfig>({
    displayName: 'ExampleWebConfig',
  });
