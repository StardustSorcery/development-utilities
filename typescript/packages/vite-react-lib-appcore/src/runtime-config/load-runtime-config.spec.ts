import {UpstreamError, ValidationError} from '@stardustsorcery/lib-common';
import {describe, expect, it, vi} from 'vitest';
import {z} from 'zod';
import {
  loadWebRuntimeConfig,
  resolveWebRuntimeConfig,
  type RuntimeConfigStandardSchemaV1,
} from '../index.js';

const appConfigSchema = z.object({
  VITE_APP_PROFILE: z.enum(['local', 'dev', 'prod']).default('local'),
  VITE_API_BASE_URL: z.string().min(1).default('/api'),
  VITE_FEATURE_FLAG: z.string().optional(),
});

type AppConfig = z.output<typeof appConfigSchema>;

function jsonResponse(
  body: string,
  init: {readonly status?: number; readonly contentType?: string} = {},
): Response {
  return new Response(body, {
    status: init.status ?? 200,
    headers:
      init.contentType !== undefined ? {'content-type': init.contentType} : {},
  });
}

describe('resolveWebRuntimeConfig', () => {
  it('merges env and overrides in order, validates via Standard Schema v1, and returns a frozen plain object', () => {
    const config = resolveWebRuntimeConfig({
      schema: appConfigSchema,
      env: {
        VITE_APP_PROFILE: 'dev',
        VITE_API_BASE_URL: 'https://dev-env.example.com/api',
      },
      overrides: {
        VITE_API_BASE_URL: 'https://override.example.com/api',
      },
    });

    expect(config).toEqual({
      VITE_APP_PROFILE: 'dev',
      VITE_API_BASE_URL: 'https://override.example.com/api',
    });
    expect(Object.isFrozen(config)).toBe(true);
  });

  it('supports custom zero-dependency Standard Schema v1 validators without Zod', () => {
    const customSchema: RuntimeConfigStandardSchemaV1<{
      readonly endpoint: string;
    }> = {
      '~standard': {
        version: 1,
        vendor: 'custom',
        validate: value => {
          const record = value as Readonly<Record<string, unknown>>;
          if (
            typeof record.VITE_ENDPOINT === 'string' &&
            record.VITE_ENDPOINT.startsWith('https://')
          ) {
            return {value: {endpoint: record.VITE_ENDPOINT}};
          }
          return {
            issues: [
              {
                path: [{key: 'VITE_ENDPOINT'}],
                message: 'Expected an https:// URL',
              },
            ],
          };
        },
      },
    };

    const valid = resolveWebRuntimeConfig({
      schema: customSchema,
      env: {VITE_ENDPOINT: 'https://api.example.com'},
    });
    expect(valid).toEqual({endpoint: 'https://api.example.com'});
    expect(Object.isFrozen(valid)).toBe(true);

    let thrown: unknown;
    try {
      resolveWebRuntimeConfig({
        schema: customSchema,
        env: {VITE_ENDPOINT: 'http://insecure.example.com'},
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(ValidationError);
    expect((thrown as ValidationError).issues).toEqual([
      {
        path: 'VITE_ENDPOINT',
        message: 'Expected an https:// URL',
      },
    ]);
  });

  it('throws ValidationError with extracted issues when Zod validation fails', () => {
    let thrown: unknown;
    try {
      resolveWebRuntimeConfig({
        schema: appConfigSchema,
        env: {
          VITE_APP_PROFILE: 'staging',
          VITE_API_BASE_URL: '',
        },
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(ValidationError);
    const validationError = thrown as ValidationError;
    expect(validationError.category).toBe('VALIDATION');
    expect(validationError.issues.map(issue => issue.path)).toEqual([
      'VITE_APP_PROFILE',
      'VITE_API_BASE_URL',
    ]);
  });

  it('throws ValidationError when given an async-only Standard Schema v1 validator', () => {
    const asyncSchema: RuntimeConfigStandardSchemaV1<AppConfig> = {
      '~standard': {
        version: 1,
        vendor: 'async-custom',
        validate: () =>
          Promise.reject(new Error('unexpected async rejection leak')),
      },
    };

    expect(() =>
      resolveWebRuntimeConfig({
        schema: asyncSchema,
      }),
    ).toThrow(ValidationError);

    expect(() =>
      resolveWebRuntimeConfig({
        schema: asyncSchema,
      }),
    ).toThrow(/Asynchronous Standard Schema validation is not supported/);
  });

  it('wraps synchronous exceptions thrown by a schema validator into ValidationError', () => {
    const throwingSchema: RuntimeConfigStandardSchemaV1<AppConfig> = {
      '~standard': {
        version: 1,
        vendor: 'throwing',
        validate: () => {
          throw new Error('validator crashed');
        },
      },
    };

    expect(() => resolveWebRuntimeConfig({schema: throwingSchema})).toThrow(
      ValidationError,
    );
  });

  it('ignores prototype-pollution keys (__proto__, constructor, prototype) in env and overrides', () => {
    const maliciousEnv = JSON.parse(
      '{"__proto__":{"pollutedEnv":true},"constructor":{"prototype":{"pollutedCtor":true}},"prototype":{"pollutedProto":true},"VITE_APP_PROFILE":"prod"}',
    ) as Readonly<Record<string, unknown>>;

    const passthroughSchema: RuntimeConfigStandardSchemaV1<
      Readonly<Record<string, unknown>>
    > = {
      '~standard': {
        version: 1,
        vendor: 'passthrough',
        validate: value => ({
          value: value as Readonly<Record<string, unknown>>,
        }),
      },
    };

    const resolved = resolveWebRuntimeConfig({
      schema: passthroughSchema,
      env: maliciousEnv,
    });

    expect(resolved).toEqual({VITE_APP_PROFILE: 'prod'});
    expect(({} as Record<string, unknown>).pollutedEnv).toBeUndefined();
    expect(({} as Record<string, unknown>).pollutedCtor).toBeUndefined();
    expect(Object.hasOwn(resolved, '__proto__')).toBe(false);
    expect(Object.hasOwn(resolved, 'constructor')).toBe(false);
    expect(Object.hasOwn(resolved, 'prototype')).toBe(false);
  });
});

describe('loadWebRuntimeConfig', () => {
  it('skips network fetch completely when url is false (static pre-built CDN/Hosting mode)', async () => {
    const fetchSpy = vi.fn<typeof globalThis.fetch>();

    const config = await loadWebRuntimeConfig({
      schema: appConfigSchema,
      url: false,
      fetch: fetchSpy,
      env: {
        VITE_APP_PROFILE: 'prod',
        VITE_API_BASE_URL: 'https://cdn-api.example.com',
      },
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(config).toEqual({
      VITE_APP_PROFILE: 'prod',
      VITE_API_BASE_URL: 'https://cdn-api.example.com',
    });
    expect(Object.isFrozen(config)).toBe(true);
  });

  it('fetches /config.json with cache: no-store and merges env < remoteJson < overrides', async () => {
    const fetchMock = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      jsonResponse(
        JSON.stringify({
          VITE_APP_PROFILE: 'prod',
          VITE_API_BASE_URL: 'https://remote.example.com/trpc',
          VITE_FEATURE_FLAG: 'from-remote',
        }),
        {contentType: 'application/json; charset=utf-8'},
      ),
    );

    const config = await loadWebRuntimeConfig({
      schema: appConfigSchema,
      fetch: fetchMock,
      env: {
        VITE_APP_PROFILE: 'local',
        VITE_API_BASE_URL: 'http://127.0.0.1:3000/trpc',
      },
      overrides: {
        VITE_FEATURE_FLAG: 'from-override',
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/config.json', {
      cache: 'no-store',
      headers: {
        accept: 'application/json',
      },
    });
    expect(config).toEqual({
      VITE_APP_PROFILE: 'prod',
      VITE_API_BASE_URL: 'https://remote.example.com/trpc',
      VITE_FEATURE_FLAG: 'from-override',
    });
    expect(Object.isFrozen(config)).toBe(true);
  });

  it('falls back safely to env + overrides when /config.json returns 404 and required is false', async () => {
    const fetchMock = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      jsonResponse('Not Found', {
        status: 404,
        contentType: 'text/plain',
      }),
    );

    const config = await loadWebRuntimeConfig({
      schema: appConfigSchema,
      fetch: fetchMock,
      env: {
        VITE_APP_PROFILE: 'dev',
      },
    });

    expect(config).toEqual({
      VITE_APP_PROFILE: 'dev',
      VITE_API_BASE_URL: '/api',
    });
  });

  it('falls back safely to env + overrides when static SPA hosting returns 200 text/html fallback and required is false', async () => {
    const fetchMock = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      jsonResponse(
        '<!doctype html><html><body><div id="root"></div></body></html>',
        {
          status: 200,
          contentType: 'text/html; charset=utf-8',
        },
      ),
    );

    const config = await loadWebRuntimeConfig({
      schema: appConfigSchema,
      fetch: fetchMock,
      env: {
        VITE_APP_PROFILE: 'prod',
        VITE_API_BASE_URL: 'https://static-spa.example.com/api',
      },
    });

    expect(config).toEqual({
      VITE_APP_PROFILE: 'prod',
      VITE_API_BASE_URL: 'https://static-spa.example.com/api',
    });
  });

  it('throws UpstreamError when required is true and response is 404 or non-JSON text/html', async () => {
    const fetch404 = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      jsonResponse('Not Found', {
        status: 404,
        contentType: 'application/json',
      }),
    );

    await expect(
      loadWebRuntimeConfig({
        schema: appConfigSchema,
        required: true,
        fetch: fetch404,
      }),
    ).rejects.toBeInstanceOf(UpstreamError);

    const fetchHtml = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      jsonResponse('<!doctype html>', {
        status: 200,
        contentType: 'text/html',
      }),
    );

    await expect(
      loadWebRuntimeConfig({
        schema: appConfigSchema,
        required: true,
        fetch: fetchHtml,
      }),
    ).rejects.toBeInstanceOf(UpstreamError);
  });

  it('throws UpstreamError on network failure or non-2xx HTTP status (e.g. 500, 403)', async () => {
    const networkFailureFetch = vi
      .fn<typeof globalThis.fetch>()
      .mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(
      loadWebRuntimeConfig({
        schema: appConfigSchema,
        fetch: networkFailureFetch,
      }),
    ).rejects.toBeInstanceOf(UpstreamError);

    const serverErrorFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      jsonResponse('Internal Server Error', {
        status: 500,
        contentType: 'text/plain',
      }),
    );

    let thrown500: unknown;
    try {
      await loadWebRuntimeConfig({
        schema: appConfigSchema,
        fetch: serverErrorFetch,
      });
    } catch (error) {
      thrown500 = error;
    }
    expect(thrown500).toBeInstanceOf(UpstreamError);
    expect((thrown500 as UpstreamError).retryable).toBe(true);

    const forbiddenFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      jsonResponse('Forbidden', {
        status: 403,
        contentType: 'text/plain',
      }),
    );

    let thrown403: unknown;
    try {
      await loadWebRuntimeConfig({
        schema: appConfigSchema,
        fetch: forbiddenFetch,
      });
    } catch (error) {
      thrown403 = error;
    }
    expect(thrown403).toBeInstanceOf(UpstreamError);
    expect((thrown403 as UpstreamError).retryable).toBe(false);
  });

  it('throws UpstreamError when content-type indicates JSON but body has malformed JSON syntax', async () => {
    const brokenJsonFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      jsonResponse('{ invalid json', {
        status: 200,
        contentType: 'application/json',
      }),
    );

    await expect(
      loadWebRuntimeConfig({
        schema: appConfigSchema,
        fetch: brokenJsonFetch,
      }),
    ).rejects.toBeInstanceOf(UpstreamError);
  });

  it('throws ValidationError when parsed JSON is not a plain object (null, array, primitive)', async () => {
    for (const nonObjectBody of [
      'null',
      '["a","b"]',
      '"hello"',
      '42',
      'true',
    ]) {
      const fetchMock = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
        jsonResponse(nonObjectBody, {
          status: 200,
          contentType: 'application/json',
        }),
      );

      await expect(
        loadWebRuntimeConfig({
          schema: appConfigSchema,
          fetch: fetchMock,
        }),
      ).rejects.toBeInstanceOf(ValidationError);
    }
  });

  it('strips prototype-pollution keys from remote JSON payloads before merging', async () => {
    const maliciousRemoteFetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(
        jsonResponse(
          '{"__proto__":{"pollutedRemote":true},"constructor":{"prototype":{"pollutedRemoteCtor":true}},"prototype":{"polluted":true},"VITE_APP_PROFILE":"prod","VITE_API_BASE_URL":"https://clean.example.com"}',
          {
            status: 200,
            contentType: 'application/json',
          },
        ),
      );

    const config = await loadWebRuntimeConfig({
      schema: appConfigSchema,
      fetch: maliciousRemoteFetch,
    });

    expect(config).toEqual({
      VITE_APP_PROFILE: 'prod',
      VITE_API_BASE_URL: 'https://clean.example.com',
    });
    expect(({} as Record<string, unknown>).pollutedRemote).toBeUndefined();
    expect(({} as Record<string, unknown>).pollutedRemoteCtor).toBeUndefined();
  });

  it('supports asynchronous Standard Schema v1 validators for both valid and invalid payloads', async () => {
    const asyncSchema: RuntimeConfigStandardSchemaV1<{
      readonly apiUrl: string;
    }> = {
      '~standard': {
        version: 1,
        vendor: 'async-validator',
        validate: async value => {
          await Promise.resolve();
          const record = value as Readonly<Record<string, unknown>>;
          if (typeof record.VITE_API_BASE_URL === 'string') {
            return {value: {apiUrl: record.VITE_API_BASE_URL}};
          }
          return {
            issues: [
              {
                path: ['VITE_API_BASE_URL'],
                message: 'VITE_API_BASE_URL is required',
              },
            ],
          };
        },
      },
    };

    const resolved = await loadWebRuntimeConfig({
      schema: asyncSchema,
      url: false,
      env: {VITE_API_BASE_URL: 'https://async.example.com'},
    });
    expect(resolved).toEqual({apiUrl: 'https://async.example.com'});
    expect(Object.isFrozen(resolved)).toBe(true);

    let thrown: unknown;
    try {
      await loadWebRuntimeConfig({
        schema: asyncSchema,
        url: false,
        env: {},
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ValidationError);
    expect((thrown as ValidationError).issues).toEqual([
      {
        path: 'VITE_API_BASE_URL',
        message: 'VITE_API_BASE_URL is required',
      },
    ]);
  });

  it('throws ValidationError when url is an empty or whitespace-only string', async () => {
    await expect(
      loadWebRuntimeConfig({
        schema: appConfigSchema,
        url: '   ',
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});
