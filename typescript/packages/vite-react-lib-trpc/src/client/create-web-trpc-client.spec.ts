import {
  REQUEST_ID_HEADER,
  ValidationError,
  isValidRequestId,
  resolveRequestId,
} from '@stardustsorcery/lib-common';
import {
  implementRouter,
  stubMutation,
  stubQuery,
  type StandardTrpcErrorData,
} from '@stardustsorcery/lib-trpc';
import {TRPCClientError, localLink, type TRPCLink} from '@trpc/client';
import {initTRPC} from '@trpc/server';
import {fetchRequestHandler} from '@trpc/server/adapters/fetch';
import {observable} from '@trpc/server/observable';
import {describe, expect, it} from 'vitest';
import {z} from 'zod';
import * as viteReactTrpcExports from '../index.js';
import {createWebTrpcClient, extractTrpcClientErrorData} from '../index.js';

interface TestServerContext {
  readonly requestId: string;
  readonly headers: Headers;
}

const contractT = initTRPC.context<TestServerContext>().create();

const testContractRouter = contractT.router({
  greeting: stubQuery(
    contractT.procedure.input(z.object({name: z.string()})).output(
      z.object({
        greeting: z.string(),
        requestId: z.string(),
        tenant: z.string().nullable(),
      }),
    ),
  ),
  createUser: stubMutation(
    contractT.procedure
      .input(z.object({email: z.string()}))
      .output(z.object({id: z.string(), email: z.string()})),
  ),
});

type TestRouter = typeof testContractRouter;

const implementedTestRouter = implementRouter(testContractRouter, {
  greeting: ({input, ctx}) => ({
    greeting: `Hello, ${input.name}!`,
    requestId: ctx.requestId,
    tenant: ctx.headers.get('x-tenant'),
  }),
  createUser: ({input}) => {
    if (!input.email.includes('@')) {
      throw new ValidationError('User payload failed validation', {
        issues: [{path: 'email', message: 'Must be a valid email address'}],
      });
    }
    return {id: 'usr_1', email: input.email};
  },
});

interface RecordedFetchCall {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
  readonly rawHeaders: RequestInit['headers'];
}

function createInMemoryTrpcFetch() {
  const calls: RecordedFetchCall[] = [];

  const customFetch = async (
    input: RequestInfo | URL | string,
    init?: RequestInit,
  ): Promise<Response> => {
    const req = new Request(input, init);
    calls.push({
      url: req.url,
      method: req.method,
      headers: req.headers,
      rawHeaders: init?.headers,
    });

    return fetchRequestHandler({
      endpoint: '/trpc',
      req,
      router: implementedTestRouter,
      createContext: ({req: incomingReq}): TestServerContext => ({
        requestId: resolveRequestId(incomingReq.headers.get(REQUEST_ID_HEADER)),
        headers: incomingReq.headers,
      }),
    });
  };

  return {calls, customFetch};
}

describe('vite-react-lib-trpc public export boundary', () => {
  it('exports only its own client and context helpers without upstream export * leakage', () => {
    expect(Object.keys(viteReactTrpcExports).sort()).toEqual([
      'createTrpcClientContext',
      'createWebTrpcClient',
      'extractTrpcClientErrorData',
    ]);
    expect('BaseError' in viteReactTrpcExports).toBe(false);
    expect('createTrpcErrorFormatter' in viteReactTrpcExports).toBe(false);
    expect('createTRPCClient' in viteReactTrpcExports).toBe(false);
  });
});

describe('createWebTrpcClient', () => {
  it('defaults to httpBatchLink (batch: true) and injects a fresh x-request-id per outbound batch', async () => {
    const {calls, customFetch} = createInMemoryTrpcFetch();
    const client = createWebTrpcClient<TestRouter>({
      url: '  https://app.example.com/trpc  ',
      fetch: customFetch,
    });

    const [ada, grace] = await Promise.all([
      client.greeting.query({name: 'Ada'}),
      client.greeting.query({name: 'Grace'}),
    ]);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain(
      'https://app.example.com/trpc/greeting,greeting',
    );
    expect(calls[0]?.url).toContain('batch=1');

    const firstBatchRequestId = calls[0]?.headers.get(REQUEST_ID_HEADER);
    expect(firstBatchRequestId).toBeDefined();
    expect(isValidRequestId(firstBatchRequestId ?? '')).toBe(true);
    expect(ada).toEqual({
      greeting: 'Hello, Ada!',
      requestId: firstBatchRequestId,
      tenant: null,
    });
    expect(grace).toEqual({
      greeting: 'Hello, Grace!',
      requestId: firstBatchRequestId,
      tenant: null,
    });

    const linus = await client.greeting.query({name: 'Linus'});
    expect(calls).toHaveLength(2);
    const secondBatchRequestId = calls[1]?.headers.get(REQUEST_ID_HEADER);
    expect(secondBatchRequestId).toBeDefined();
    expect(secondBatchRequestId).not.toBe(firstBatchRequestId);
    expect(linus.requestId).toBe(secondBatchRequestId);
  });

  it('switches to unbatched httpLink when batch is false and accepts URL instances', async () => {
    const {calls, customFetch} = createInMemoryTrpcFetch();
    const observedBatchSizes: number[] = [];

    const client = createWebTrpcClient<TestRouter>({
      url: new URL('https://app.example.com/trpc'),
      batch: false,
      fetch: customFetch,
      headers: ({operations}) => {
        observedBatchSizes.push(operations.length);
        return {'x-tenant': `ops-${operations.length}`};
      },
    });

    const [first, second] = await Promise.all([
      client.greeting.query({name: 'One'}),
      client.greeting.query({name: 'Two'}),
    ]);

    expect(calls).toHaveLength(2);
    expect(observedBatchSizes).toEqual([1, 1]);
    expect(calls[0]?.url).not.toContain('batch=1');
    expect(calls[1]?.url).not.toContain('batch=1');
    expect(first.requestId).not.toBe(second.requestId);
    expect(first.tenant).toBe('ops-1');
    expect(second.tenant).toBe('ops-1');
  });

  it('respects WebTrpcBatchOptions limits (maxItems and maxURLLength)', async () => {
    const {calls, customFetch} = createInMemoryTrpcFetch();
    const client = createWebTrpcClient<TestRouter>({
      url: 'https://app.example.com/trpc',
      batch: {maxItems: 2, maxURLLength: 2048},
      fetch: customFetch,
    });

    const results = await Promise.all([
      client.greeting.query({name: 'A'}),
      client.greeting.query({name: 'B'}),
      client.greeting.query({name: 'C'}),
    ]);

    expect(results.map(r => r.greeting)).toEqual([
      'Hello, A!',
      'Hello, B!',
      'Hello, C!',
    ]);
    expect(calls).toHaveLength(2);

    const urlCappedSetup = createInMemoryTrpcFetch();
    const urlCappedClient = createWebTrpcClient<TestRouter>({
      url: 'https://app.example.com/trpc',
      batch: {maxURLLength: 110},
      fetch: urlCappedSetup.customFetch,
    });

    await Promise.all([
      urlCappedClient.greeting.query({name: 'AlphaUser'}),
      urlCappedClient.greeting.query({name: 'BetaUser'}),
    ]);
    expect(urlCappedSetup.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('supports custom generateRequestId, preserves explicit case-insensitive x-request-id headers, and supports injectRequestId: false', async () => {
    const {calls, customFetch} = createInMemoryTrpcFetch();
    let seq = 0;

    const customGenClient = createWebTrpcClient<TestRouter>({
      url: 'https://app.example.com/trpc',
      fetch: customFetch,
      generateRequestId: () => {
        seq += 1;
        return `web-req-${seq}`;
      },
      headers: async ({operations}) => {
        await Promise.resolve();
        const firstInput = operations[0].input as {readonly name?: string};
        if (firstInput.name === 'ExplicitRecord') {
          return {'X-Request-Id': 'caller-explicit-01', 'x-tenant': 'record'};
        }
        if (firstInput.name === 'ExplicitHeaders') {
          return new Headers([
            ['X-REQUEST-ID', 'caller-headers-02'],
            ['x-tenant', 'headers-instance'],
          ]);
        }
        if (firstInput.name === 'BlankHeader') {
          return {'X-Request-Id': '   ', 'x-tenant': 'blank-replaced'};
        }
        return {'x-request-id': undefined, 'x-tenant': 'generated'};
      },
    });

    const generatedRes = await customGenClient.greeting.query({
      name: 'Generated',
    });
    expect(generatedRes.requestId).toBe('web-req-1');
    expect(generatedRes.tenant).toBe('generated');

    const explicitRecordRes = await customGenClient.greeting.query({
      name: 'ExplicitRecord',
    });
    expect(explicitRecordRes.requestId).toBe('caller-explicit-01');
    expect(seq).toBe(1);

    const explicitHeadersRes = await customGenClient.greeting.query({
      name: 'ExplicitHeaders',
    });
    expect(explicitHeadersRes.requestId).toBe('caller-headers-02');
    expect(explicitHeadersRes.tenant).toBe('headers-instance');
    expect(seq).toBe(1);

    const blankReplacedRes = await customGenClient.greeting.query({
      name: 'BlankHeader',
    });
    expect(blankReplacedRes.requestId).toBe('web-req-2');
    expect(blankReplacedRes.tenant).toBe('blank-replaced');

    const noInjectSetup = createInMemoryTrpcFetch();
    const noInjectClient = createWebTrpcClient<TestRouter>({
      url: 'https://app.example.com/trpc',
      fetch: noInjectSetup.customFetch,
      injectRequestId: false,
      headers: [['x-tenant', 'cors-strict']],
    });

    const noInjectRes = await noInjectClient.greeting.query({name: 'NoHeader'});
    expect(noInjectSetup.calls[0]?.headers.has(REQUEST_ID_HEADER)).toBe(false);
    expect(noInjectRes.tenant).toBe('cors-strict');
    expect(calls).toHaveLength(4);
  });

  it('rejects invalid custom generateRequestId values and prevents __proto__ pollution when merging headers', async () => {
    const {customFetch} = createInMemoryTrpcFetch();

    const invalidGeneratorClient = createWebTrpcClient<TestRouter>({
      url: 'https://app.example.com/trpc',
      fetch: customFetch,
      generateRequestId: () => 'invalid id with spaces!',
    });

    await expect(
      invalidGeneratorClient.greeting.query({name: 'BadId'}),
    ).rejects.toThrow(/isValidRequestId/);

    const maliciousHeaders = JSON.parse(
      '{"__proto__":{"pollutedByWebTrpcHeaders":"yes"},"x-tenant":"safe-merge"}',
    ) as Record<string, string>;

    const protoSafeSetup = createInMemoryTrpcFetch();
    const protoSafeClient = createWebTrpcClient<TestRouter>({
      url: 'https://app.example.com/trpc',
      batch: false,
      injectRequestId: false,
      headers: () => {
        const clean: Record<string, string> = {};
        for (const [key, value] of Object.entries(maliciousHeaders)) {
          if (typeof value === 'string') {
            Object.defineProperty(clean, key, {
              value,
              enumerable: true,
              configurable: true,
              writable: true,
            });
          }
        }
        Object.defineProperty(clean, '__proto__', {
          value: 'proto-header-value',
          enumerable: true,
          configurable: true,
          writable: true,
        });
        return clean;
      },
      fetch: protoSafeSetup.customFetch,
    });

    const res = await protoSafeClient.greeting.query({name: 'Safe'});
    expect(res.tenant).toBe('safe-merge');
    expect(
      ({} as Record<string, unknown>).pollutedByWebTrpcHeaders,
    ).toBeUndefined();
    expect(
      Object.getPrototypeOf(protoSafeSetup.calls[0]?.rawHeaders ?? {}),
    ).toBe(Object.prototype);
  });

  it('supports prepended middleware links in URL mode and custom terminating links mode without url', async () => {
    const {customFetch} = createInMemoryTrpcFetch();
    const seenPaths: string[] = [];

    const recordingLink: TRPCLink<TestRouter> = () => {
      return ({op, next}) =>
        observable(observer => {
          seenPaths.push(op.path);
          return next(op).subscribe(observer);
        });
    };

    const urlClientWithMiddleware = createWebTrpcClient<TestRouter>({
      url: 'https://app.example.com/trpc',
      links: [recordingLink],
      fetch: customFetch,
    });

    const urlRes = await urlClientWithMiddleware.greeting.query({name: 'Link'});
    expect(urlRes.greeting).toBe('Hello, Link!');
    expect(seenPaths).toEqual(['greeting']);

    const localClient = createWebTrpcClient<TestRouter>({
      links: [
        recordingLink,
        localLink({
          router: implementedTestRouter,
          createContext: () =>
            Promise.resolve({
              requestId: 'local-req-1',
              headers: new Headers({'x-tenant': 'in-memory'}),
            }),
        }),
      ],
    });

    const localRes = await localClient.greeting.query({name: 'Local'});
    expect(localRes).toEqual({
      greeting: 'Hello, Local!',
      requestId: 'local-req-1',
      tenant: 'in-memory',
    });
    expect(seenPaths).toEqual(['greeting', 'greeting']);
  });

  it('supports routers configured with a custom data transformer', async () => {
    const isoDateTransformer = {
      serialize: (value: unknown): unknown =>
        value instanceof Date ? {__date: value.toISOString()} : value,
      deserialize: (value: unknown): unknown => {
        if (
          typeof value === 'object' &&
          value !== null &&
          '__date' in value &&
          typeof (value as {readonly __date: unknown}).__date === 'string'
        ) {
          return new Date((value as {readonly __date: string}).__date);
        }
        return value;
      },
    };

    const transformedT = initTRPC.create({transformer: isoDateTransformer});
    const transformedRouter = transformedT.router({
      echoDate: transformedT.procedure
        .input(z.date())
        .query(({input}) => new Date(input.getTime() + 1_000)),
    });

    const client = createWebTrpcClient<typeof transformedRouter>({
      url: 'https://app.example.com/trpc',
      transformer: isoDateTransformer,
      fetch: async (input, init) =>
        fetchRequestHandler({
          endpoint: '/trpc',
          req: new Request(input, init),
          router: transformedRouter,
          createContext: () => ({}),
        }),
    });

    const sent = new Date('2026-04-01T00:00:00.000Z');
    const echoed = await client.echoDate.query(sent);
    expect(echoed).toBeInstanceOf(Date);
    expect(echoed.toISOString()).toBe('2026-04-01T00:00:01.000Z');
  });

  it('validates url, batch limits, and custom links options eagerly with RangeError', () => {
    expect(() => createWebTrpcClient<TestRouter>({url: ''})).toThrow(
      RangeError,
    );
    expect(() => createWebTrpcClient<TestRouter>({url: '   '})).toThrow(
      RangeError,
    );
    expect(() =>
      createWebTrpcClient<TestRouter>({
        url: 'https://app.example.com/trpc',
        batch: {maxItems: 0},
      }),
    ).toThrow(RangeError);
    expect(() =>
      createWebTrpcClient<TestRouter>({
        url: 'https://app.example.com/trpc',
        batch: {maxItems: -2},
      }),
    ).toThrow(RangeError);
    expect(() =>
      createWebTrpcClient<TestRouter>({
        url: 'https://app.example.com/trpc',
        batch: {maxItems: 1.5},
      }),
    ).toThrow(RangeError);
    expect(() =>
      createWebTrpcClient<TestRouter>({
        url: 'https://app.example.com/trpc',
        batch: {maxItems: Number.POSITIVE_INFINITY},
      }),
    ).toThrow(RangeError);
    expect(() =>
      createWebTrpcClient<TestRouter>({
        url: 'https://app.example.com/trpc',
        batch: {maxURLLength: 0},
      }),
    ).toThrow(RangeError);
    expect(() =>
      createWebTrpcClient<TestRouter>({
        url: 'https://app.example.com/trpc',
        batch: {maxURLLength: Number.NaN},
      }),
    ).toThrow(RangeError);
    expect(() =>
      createWebTrpcClient<TestRouter>({
        links: [] as unknown as readonly [
          TRPCLink<TestRouter>,
          ...TRPCLink<TestRouter>[],
        ],
      }),
    ).toThrow(RangeError);
  });
});

describe('extractTrpcClientErrorData', () => {
  it('extracts StandardTrpcErrorData from wire errors formatted by @stardustsorcery/lib-trpc', async () => {
    const {customFetch} = createInMemoryTrpcFetch();
    const client = createWebTrpcClient<TestRouter>({
      url: 'https://app.example.com/trpc',
      fetch: customFetch,
      generateRequestId: () => 'req-err-42',
    });

    let caught: unknown;
    try {
      await client.createUser.mutate({email: 'not-an-email'});
    } catch (error) {
      caught = error;
    }

    const extracted: StandardTrpcErrorData | undefined =
      extractTrpcClientErrorData(caught);
    expect(extracted).toEqual({
      code: 'BAD_REQUEST',
      httpStatus: 400,
      path: 'createUser',
      appCode: 'VALIDATION_FAILED',
      requestId: 'req-err-42',
      retryable: false,
      errors: [{path: 'email', message: 'Must be a valid email address'}],
    });
  });

  it('returns undefined for non-TRPCClientError values or unformatted TRPCClientError payloads', () => {
    expect(extractTrpcClientErrorData(undefined)).toBeUndefined();
    expect(extractTrpcClientErrorData(null)).toBeUndefined();
    expect(extractTrpcClientErrorData('boom')).toBeUndefined();
    expect(
      extractTrpcClientErrorData(new Error('network down')),
    ).toBeUndefined();

    const networkTrpcError = new TRPCClientError<TestRouter>('Failed to fetch');
    expect(extractTrpcClientErrorData(networkTrpcError)).toBeUndefined();

    const malformedShapeError = TRPCClientError.from<TestRouter>({
      error: {
        code: -32600,
        message: 'Unformatted upstream error',
        data: {code: 'BAD_REQUEST'},
      },
    });
    expect(extractTrpcClientErrorData(malformedShapeError)).toBeUndefined();
  });
});
