import {
  UpstreamError,
  ValidationError,
  extractValidationIssues,
} from '@stardustsorcery/lib-common';

/**
 * Standard Schema v1 validation failure issue shape (`~standard.validate`).
 */
export interface RuntimeConfigStandardSchemaIssue {
  readonly message: string;
  readonly path?:
    | readonly (
        | PropertyKey
        | {
            readonly key: PropertyKey;
          }
      )[]
    | undefined;
}

/**
 * Standard Schema v1 validation result (`{ value }` on success or `{ issues }` on failure).
 */
export type RuntimeConfigStandardSchemaResult<TOutput = unknown> =
  | {
      readonly value: TOutput;
      readonly issues?: undefined;
    }
  | {
      readonly issues: readonly RuntimeConfigStandardSchemaIssue[];
    };

/**
 * Validator-agnostic Standard Schema v1 structural interface (`zod`, `valibot`, `arktype`, etc.)
 * requiring zero runtime validator dependencies.
 */
export interface RuntimeConfigStandardSchemaV1<TOutput = unknown> {
  readonly '~standard': {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown,
    ) =>
      | RuntimeConfigStandardSchemaResult<TOutput>
      | Promise<RuntimeConfigStandardSchemaResult<TOutput>>;
  };
}

/**
 * Options for synchronous build-time configuration validation via {@link resolveWebRuntimeConfig}.
 */
export interface ResolveWebRuntimeConfigOptions<TOutput> {
  /** Standard Schema v1 validator (`zod`, `valibot`, `arktype`, etc.). */
  readonly schema: RuntimeConfigStandardSchemaV1<TOutput>;
  /** Build-time fallback record (typically Vite's `import.meta.env`). */
  readonly env?: Readonly<Record<string, unknown>>;
  /** Optional explicit overrides taking highest precedence (useful in tests). */
  readonly overrides?: Readonly<Record<string, unknown>>;
}

/**
 * Options for asynchronous container/CDN runtime configuration loading via {@link loadWebRuntimeConfig}.
 */
export interface LoadWebRuntimeConfigOptions<
  TOutput,
> extends ResolveWebRuntimeConfigOptions<TOutput> {
  /**
   * Runtime JSON endpoint mounted via ConfigMap/CDN (`'/config.json'` by default),
   * or `false` to skip network `fetch` completely for pre-built static deployments.
   *
   * @default '/config.json'
   */
  readonly url?: string | false;
  /**
   * When `true`, missing (`404`) or non-JSON (e.g. static SPA `text/html` fallback)
   * responses fail fast with {@link UpstreamError} instead of falling back to `env`.
   *
   * @default false
   */
  readonly required?: boolean;
  /**
   * Optional custom WHATWG `fetch` implementation (`globalThis.fetch` by default).
   */
  readonly fetch?: typeof globalThis.fetch;
}

const FORBIDDEN_CONFIG_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

function defineOwnProperty(
  target: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isPromiseLike<T>(value: unknown): value is PromiseLike<T> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    'then' in value &&
    typeof (value as {readonly then?: unknown}).then === 'function'
  );
}

/**
 * Merges configuration layers in lowest-to-highest precedence order while ignoring
 * prototype-pollution keys (`__proto__`, `constructor`, `prototype`) and defining
 * own data properties safely via `Object.defineProperty`.
 */
function mergeConfigLayers(
  ...layers: readonly (Readonly<Record<string, unknown>> | undefined)[]
): Readonly<Record<string, unknown>> {
  const merged: Record<string, unknown> = {};

  for (const layer of layers) {
    if (layer === undefined) {
      continue;
    }
    for (const key of Object.keys(layer)) {
      if (FORBIDDEN_CONFIG_KEYS.has(key) || !Object.hasOwn(layer, key)) {
        continue;
      }
      defineOwnProperty(merged, key, layer[key]);
    }
  }

  return Object.freeze(merged);
}

function freezeValidatedOutput<TOutput>(value: TOutput): Readonly<TOutput> {
  if (isPlainObject(value)) {
    const safeCopy: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      if (FORBIDDEN_CONFIG_KEYS.has(key) || !Object.hasOwn(value, key)) {
        continue;
      }
      defineOwnProperty(safeCopy, key, value[key]);
    }
    return Object.freeze(safeCopy) as unknown as Readonly<TOutput>;
  }
  if (typeof value === 'object' && value !== null) {
    return Object.freeze(value);
  }
  return value;
}

function createSchemaValidationError(
  resultOrError: unknown,
  cause?: unknown,
): ValidationError {
  const issues = extractValidationIssues(resultOrError) ?? [];
  const summary =
    issues.length > 0
      ? `Web runtime configuration validation failed (${issues
          .map(issue =>
            issue.path !== undefined
              ? `${issue.path}: ${issue.message}`
              : issue.message,
          )
          .join('; ')})`
      : 'Web runtime configuration validation failed';

  return new ValidationError(summary, {
    code: 'RUNTIME_CONFIG_VALIDATION_FAILED',
    issues,
    ...(cause !== undefined ? {cause} : {}),
  });
}

function unwrapStandardSchemaResult<TOutput>(
  result: RuntimeConfigStandardSchemaResult<TOutput>,
): Readonly<TOutput> {
  if (result.issues !== undefined) {
    throw createSchemaValidationError(result);
  }
  return freezeValidatedOutput(result.value);
}

function resolveFetchImplementation(
  url: string,
  customFetch?: typeof globalThis.fetch,
): typeof globalThis.fetch {
  if (customFetch !== undefined) {
    return customFetch;
  }
  if (typeof globalThis.fetch !== 'function') {
    throw new UpstreamError(
      `Failed to fetch web runtime configuration from "${url}": globalThis.fetch is unavailable.`,
      {
        code: 'RUNTIME_CONFIG_FETCH_UNAVAILABLE',
        retryable: false,
      },
    );
  }
  return globalThis.fetch.bind(globalThis);
}

async function fetchRemoteRuntimeConfig(
  url: string,
  required: boolean,
  customFetch?: typeof globalThis.fetch,
): Promise<Readonly<Record<string, unknown>> | undefined> {
  const trimmedUrl = url.trim();
  if (trimmedUrl === '') {
    throw new ValidationError(
      'Invalid web runtime configuration URL: expected a non-empty URL string or false.',
      {
        code: 'RUNTIME_CONFIG_INVALID_URL',
      },
    );
  }

  const fetchImpl = resolveFetchImplementation(trimmedUrl, customFetch);

  let response: Response;
  try {
    response = await fetchImpl(trimmedUrl, {
      cache: 'no-store',
      headers: {
        accept: 'application/json',
      },
    });
  } catch (cause) {
    throw new UpstreamError(
      `Failed to fetch web runtime configuration from "${trimmedUrl}"`,
      {
        code: 'RUNTIME_CONFIG_FETCH_FAILED',
        cause,
      },
    );
  }

  if (response.status === 404) {
    if (!required) {
      return undefined;
    }
    throw new UpstreamError(
      `Required web runtime configuration at "${trimmedUrl}" returned HTTP 404.`,
      {
        code: 'RUNTIME_CONFIG_NOT_FOUND',
        retryable: false,
      },
    );
  }

  if (!response.ok) {
    throw new UpstreamError(
      `Failed to load web runtime configuration from "${trimmedUrl}" (HTTP ${response.status}).`,
      {
        code: 'RUNTIME_CONFIG_HTTP_ERROR',
        retryable: response.status >= 500 || response.status === 429,
      },
    );
  }

  const rawContentType = response.headers.get('content-type') ?? '';
  const isJsonContentType = rawContentType.toLowerCase().includes('json');

  if (!isJsonContentType) {
    if (!required) {
      return undefined;
    }
    const label = rawContentType.trim() !== '' ? rawContentType : '<empty>';
    throw new UpstreamError(
      `Required web runtime configuration at "${trimmedUrl}" returned non-JSON content-type "${label}".`,
      {
        code: 'RUNTIME_CONFIG_INVALID_CONTENT_TYPE',
        retryable: false,
      },
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = await response.json();
  } catch (cause) {
    throw new UpstreamError(
      `Malformed JSON in web runtime configuration from "${trimmedUrl}"`,
      {
        code: 'RUNTIME_CONFIG_MALFORMED_JSON',
        cause,
        retryable: false,
      },
    );
  }

  if (!isPlainObject(parsedJson)) {
    throw new ValidationError(
      `Web runtime configuration from "${trimmedUrl}" must be a plain JSON object.`,
      {
        code: 'RUNTIME_CONFIG_INVALID_ROOT',
      },
    );
  }

  return parsedJson;
}

/**
 * Synchronously merges build-time `env` (`import.meta.env`) and `overrides`, validates
 * the merged configuration against a Standard Schema v1 validator, and returns a frozen object.
 *
 * Throws {@link ValidationError} if schema validation fails or returns an asynchronous Promise.
 */
export function resolveWebRuntimeConfig<TOutput>(
  options: ResolveWebRuntimeConfigOptions<TOutput>,
): Readonly<TOutput> {
  const merged = mergeConfigLayers(options.env, options.overrides);

  let rawResult:
    | RuntimeConfigStandardSchemaResult<TOutput>
    | Promise<RuntimeConfigStandardSchemaResult<TOutput>>;
  try {
    rawResult = options.schema['~standard'].validate(merged);
  } catch (cause) {
    if (cause instanceof ValidationError) {
      throw cause;
    }
    throw createSchemaValidationError(cause, cause);
  }

  if (isPromiseLike<RuntimeConfigStandardSchemaResult<TOutput>>(rawResult)) {
    void Promise.resolve(rawResult).catch(() => {
      // Prevent unhandled rejection when rejecting an async schema in synchronous mode.
    });
    throw new ValidationError(
      'Asynchronous Standard Schema validation is not supported by resolveWebRuntimeConfig; use loadWebRuntimeConfig instead.',
      {
        code: 'RUNTIME_CONFIG_ASYNC_SCHEMA_UNSUPPORTED',
      },
    );
  }

  return unwrapStandardSchemaResult(rawResult);
}

/**
 * Loads optional or required runtime JSON configuration (`'/config.json'` by default, or skipped when `url: false`),
 * merges `env` < `remoteJson` < `overrides` safely against prototype pollution, validates via Standard Schema v1,
 * and returns the frozen configuration object.
 */
export async function loadWebRuntimeConfig<TOutput>(
  options: LoadWebRuntimeConfigOptions<TOutput>,
): Promise<Readonly<TOutput>> {
  const url = options.url ?? '/config.json';
  const required = options.required ?? false;

  const remoteConfig =
    url === false
      ? undefined
      : await fetchRemoteRuntimeConfig(url, required, options.fetch);

  const merged = mergeConfigLayers(
    options.env,
    remoteConfig,
    options.overrides,
  );

  let result: RuntimeConfigStandardSchemaResult<TOutput>;
  try {
    result = await options.schema['~standard'].validate(merged);
  } catch (cause) {
    if (cause instanceof ValidationError) {
      throw cause;
    }
    throw createSchemaValidationError(cause, cause);
  }

  return unwrapStandardSchemaResult(result);
}
