import type {ReactElement} from 'react';
import {useRuntimeConfig} from '../config/web-config.js';

/**
 * Header status bar reading validated runtime configuration from `useRuntimeConfig()`.
 */
export function RuntimeStatusBar(): ReactElement {
  const config = useRuntimeConfig();

  return (
    <header aria-label="Runtime configuration">
      <h1>{config.VITE_APP_TITLE}</h1>
      <div>
        <span>Profile: </span>
        <strong data-testid="runtime-profile">{config.VITE_APP_PROFILE}</strong>
      </div>
      <div>
        <span>tRPC Endpoint: </span>
        <code data-testid="runtime-api-url">{config.VITE_API_BASE_URL}</code>
      </div>
      <div>
        <span>Default Actor: </span>
        <code data-testid="runtime-actor-id">
          {config.VITE_DEFAULT_ACTOR_ID ?? 'anonymous'}
        </code>
      </div>
    </header>
  );
}
