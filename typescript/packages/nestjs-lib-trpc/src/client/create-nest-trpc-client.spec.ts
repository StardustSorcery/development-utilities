import {
  REQUEST_ID_HEADER,
  ResourceNotFoundError,
  ValidationError,
  isValidRequestId,
} from '@stardustsorcery/lib-common';
import {
  implementRouter,
  stubMutation,
  stubQuery,
} from '@stardustsorcery/lib-trpc';
import {runWithRequestContext} from '@stardustsorcery/nestjs-lib-common';
import {
  TRPCClientError,
  httpLink,
  localLink,
  type TRPCLink,
} from '@trpc/client';
import {initTRPC} from '@trpc/server';
import {fetchRequestHandler} from '@trpc/server/adapters/fetch';
import {describe, expect, it} from 'vitest';
import {z} from 'zod';
import * as clientExports from './index.js';
import {
  createNestTrpcClient,
  extractTrpcClientErrorData,
  validateNestTrpcClientOptions,
} from './index.js';

interface UpstreamContext {
  readonly inboundRequestId: string | undefined;
  readonly actorHeader: string | undefined;
  readonly customHeader: string | undefined;
}

const t = initTRPC
  .context<UpstreamContext>()
  .create({allowOutsideOfServer: true});

const upstreamContract = t.router({
  inspectCall: stubQuery(
    t.procedure.input(z.object({label: z.string()})).output(
      z.object({
        label: z.string(),
        inboundRequestId: z.string().nullable(),
        actorHeader: z.string().nullable(),
        customHeader: z.string().nullable(),
      }),
    ),
  ),
  createWidget: stubMutation(
    t.procedure.input(z.object({name: z.string().min(1)})).output(
      z.object({
        id: z.string(),
        name: z.string(),
        inboundRequestId: z.string().nullable(),
      }),
    ),
  ),
  failWithDomainError: stubQuery(
    t.procedure
      .input(z.enum(['not_found', 'validation']))
      .output(z.object({ok: z.boolean()})),
  ),
});

type UpstreamRouter = typeof upstreamContract;

const implementedUpstreamRouter = implementRouter<
  UpstreamRouter,
  UpstreamContext
>(
  upstreamContract,
  {
    inspectCall: ({input, ctx}) => ({
      label: input.label,
      inboundRequestId: ctx.inboundRequestId ?? null,
      actorHeader: ctx.actorHeader ?? null,
      customHeader: ctx.customHeader ?? null,
    }),
    createWidget: ({input, ctx}) => ({
      id: 'w-1',
      name: input.name,
      inboundRequestId: ctx.inboundRequestId ?? null,
    }),
    failWithDomainError: ({input}) => {
      if (input === 'not_found') {
        throw new ResourceNotFoundError('Widget', 'w-404');
      }
      throw new ValidationError('Invalid widget payload', {
        issues: [{path: 'name', message: 'Name is reserved'}],
      });
    },
  },
  {
    resolveRequestId: ctx => ctx?.inboundRequestId,
  },
);

type TrpcFetchFn = NonNullable<Parameters<typeof httpLink>[0]['fetch']>;

function createInMemoryTrpcFetch() {
  const recordedRequests: {
    readonly url: string;
    readonly method: string;
    readonly headers: Headers;
  }[] = [];

  const customFetch = (async (
    input: Parameters<typeof globalThis.fetch>[0],
    init?: Parameters<typeof globalThis.fetch>[1],
  ) => {
    const req = new Request(input, init);
    recordedRequests.push({
      url: req.url,
      method: req.method,
      headers: req.headers,
    });

    return fetchRequestHandler({
      endpoint: '/trpc',
      req,
      router: implementedUpstreamRouter,
      createContext: ({req: incoming}) => ({
        inboundRequestId: incoming.headers.get(REQUEST_ID_HEADER) ?? undefined,
        actorHeader: incoming.headers.get('x-actor-id') ?? undefined,
        customHeader: incoming.headers.get('x-extra') ?? undefined,
      }),
    });
  }) as TrpcFetchFn;

  return {customFetch, recordedRequests};
}

describe('createNestTrpcClient & extractTrpcClientErrorData', () => {
  it('defaults to unbatched httpLink (batch: false) and auto-propagates ambient RequestContext getRequestId unless resolveRequestId: false', async () => {
    const {customFetch, recordedRequests} = createInMemoryTrpcFetch();

    const client = createNestTrpcClient<UpstreamRouter>({
      url: '  http://upstream.internal/trpc  ',
      fetch: customFetch,
    });

    const [tenantA, tenantB] = await Promise.all([
      runWithRequestContext({requestId: 'req-tenant-a'}, () =>
        client.inspectCall.query({label: 'A'}),
      ),
      runWithRequestContext({requestId: 'req-tenant-b'}, () =>
        client.inspectCall.query({label: 'B'}),
      ),
    ]);

    expect(recordedRequests).toHaveLength(2);
    expect(tenantA).toEqual({
      label: 'A',
      inboundRequestId: 'req-tenant-a',
      actorHeader: null,
      customHeader: null,
    });
    expect(tenantB).toEqual({
      label: 'B',
      inboundRequestId: 'req-tenant-b',
      actorHeader: null,
      customHeader: null,
    });

    const disabledClient = createNestTrpcClient<UpstreamRouter>({
      url: 'http://upstream.internal/trpc',
      fetch: customFetch,
      resolveRequestId: false,
    });
    const disabledRes = await runWithRequestContext(
      {requestId: 'req-should-not-propagate'},
      () => disabledClient.inspectCall.query({label: 'disabled'}),
    );
    expect(disabledRes.inboundRequestId).toBeNull();
  });

  it('sanitizes untrusted resolveRequestId values, supports generateFallbackRequestId, and omits header when unconfigured', async () => {
    const {customFetch, recordedRequests} = createInMemoryTrpcFetch();

    const bareClient = createNestTrpcClient<UpstreamRouter>({
      url: new URL('http://upstream.internal/trpc'),
      fetch: customFetch,
      headers: {'x-actor-id': 'service-worker', ignored: undefined},
    });
    const bareRes = await bareClient.inspectCall.query({label: 'bare'});
    expect(bareRes.inboundRequestId).toBeNull();
    expect(bareRes.actorHeader).toBe('service-worker');

    let currentCandidate: string | undefined = '  bad\r\ninjected-header  ';
    const fallbackClient = createNestTrpcClient<UpstreamRouter>({
      url: 'http://upstream.internal/trpc',
      fetch: customFetch,
      resolveRequestId: () => currentCandidate,
      generateFallbackRequestId: true,
    });

    const generatedRes = await fallbackClient.createWidget.mutate({
      name: 'FallbackWidget',
    });
    expect(generatedRes.inboundRequestId).not.toBeNull();
    expect(isValidRequestId(generatedRes.inboundRequestId ?? '')).toBe(true);

    currentCandidate = '  valid-upstream-id:01  ';
    const validRes = await fallbackClient.createWidget.mutate({
      name: 'ExplicitWidget',
    });
    expect(validRes.inboundRequestId).toBe('valid-upstream-id:01');
    expect(recordedRequests).toHaveLength(3);
  });

  it('preserves explicit x-request-id headers across plain objects, Headers, and tuple iterables while guarding __proto__', async () => {
    const {customFetch} = createInMemoryTrpcFetch();

    const dynamicHeaderClient = createNestTrpcClient<UpstreamRouter>({
      url: 'http://upstream.internal/trpc',
      fetch: customFetch,
      resolveRequestId: () => 'als-default-id',
      headers: ({operations}) => {
        const firstInput = operations[0].input as {readonly label?: string};
        if (firstInput.label === 'override-object') {
          return {'X-Request-Id': 'explicit-obj-id', 'x-actor-id': 'actor-1'};
        }
        if (firstInput.label === 'override-headers-instance') {
          return new Headers({
            'X-Request-Id': 'explicit-headers-id',
            'x-actor-id': 'actor-2',
          });
        }
        if (firstInput.label === 'blank-override') {
          return [
            ['X-Request-Id', '   '],
            ['x-extra', 'one'],
            ['x-extra', 'two'],
          ];
        }
        return JSON.parse(
          '{"__proto__":{"pollutedByTrpcHeaders":true},"x-actor-id":"safe-actor"}',
        ) as Record<string, string>;
      },
    });

    const objRes = await dynamicHeaderClient.inspectCall.query({
      label: 'override-object',
    });
    expect(objRes.inboundRequestId).toBe('explicit-obj-id');
    expect(objRes.actorHeader).toBe('actor-1');

    const headersRes = await dynamicHeaderClient.inspectCall.query({
      label: 'override-headers-instance',
    });
    expect(headersRes.inboundRequestId).toBe('explicit-headers-id');
    expect(headersRes.actorHeader).toBe('actor-2');

    const blankOverrideRes = await dynamicHeaderClient.inspectCall.query({
      label: 'blank-override',
    });
    expect(blankOverrideRes.inboundRequestId).toBe('als-default-id');
    expect(blankOverrideRes.customHeader).toContain('one');

    const protoSafeRes = await dynamicHeaderClient.inspectCall.query({
      label: 'proto-check',
    });
    expect(protoSafeRes.inboundRequestId).toBe('als-default-id');
    expect(protoSafeRes.actorHeader).toBe('safe-actor');
    expect(
      ({} as Record<string, unknown>).pollutedByTrpcHeaders,
    ).toBeUndefined();
  });

  it('supports opt-in httpBatchLink (batch: true and TrpcBatchOptions), middleware links, and custom terminating links', async () => {
    const {customFetch, recordedRequests} = createInMemoryTrpcFetch();
    const observedOps: string[] = [];

    const passthroughMiddlewareLink: TRPCLink<UpstreamRouter> =
      () =>
      ({op, next}) => {
        observedOps.push(op.path);
        return next(op);
      };

    const batchedClient = createNestTrpcClient<UpstreamRouter>({
      url: 'http://upstream.internal/trpc',
      fetch: customFetch,
      batch: {maxItems: 2, maxURLLength: 4096},
      links: [passthroughMiddlewareLink],
      headers: new Headers({'x-actor-id': 'batch-worker'}),
    });

    const [r1, r2, r3] = await Promise.all([
      batchedClient.inspectCall.query({label: '1'}),
      batchedClient.inspectCall.query({label: '2'}),
      batchedClient.inspectCall.query({label: '3'}),
    ]);

    expect([r1.label, r2.label, r3.label]).toEqual(['1', '2', '3']);
    // maxItems: 2 splits 3 concurrent calls into 2 HTTP batch requests instead of 3
    expect(recordedRequests).toHaveLength(2);
    expect(observedOps).toEqual(['inspectCall', 'inspectCall', 'inspectCall']);

    const localClient = createNestTrpcClient<UpstreamRouter>({
      links: [
        localLink({
          router: implementedUpstreamRouter,
          createContext: () =>
            Promise.resolve({
              inboundRequestId: 'in-proc-local',
              actorHeader: 'local-caller',
              customHeader: undefined,
            }),
        }),
      ],
    });
    const localRes = await localClient.inspectCall.query({label: 'local'});
    expect(localRes).toEqual({
      label: 'local',
      inboundRequestId: 'in-proc-local',
      actorHeader: 'local-caller',
      customHeader: null,
    });
  });

  it('extracts StandardTrpcErrorData cleanly from upstream lib-trpc errors via extractTrpcClientErrorData', async () => {
    const {customFetch} = createInMemoryTrpcFetch();
    const client = createNestTrpcClient<UpstreamRouter>({
      url: 'http://upstream.internal/trpc',
      fetch: customFetch,
      resolveRequestId: () => 'req-err-correlation',
    });

    let notFoundErr: unknown;
    try {
      await client.failWithDomainError.query('not_found');
    } catch (error) {
      notFoundErr = error;
    }

    expect(extractTrpcClientErrorData(notFoundErr)).toEqual({
      code: 'NOT_FOUND',
      httpStatus: 404,
      path: 'failWithDomainError',
      appCode: 'RESOURCE_NOT_FOUND',
      requestId: 'req-err-correlation',
      retryable: false,
    });

    let validationErr: unknown;
    try {
      await client.failWithDomainError.query('validation');
    } catch (error) {
      validationErr = error;
    }

    expect(extractTrpcClientErrorData(validationErr)).toEqual({
      code: 'BAD_REQUEST',
      httpStatus: 400,
      path: 'failWithDomainError',
      appCode: 'VALIDATION_FAILED',
      requestId: 'req-err-correlation',
      retryable: false,
      errors: [{path: 'name', message: 'Name is reserved'}],
    });

    expect(extractTrpcClientErrorData(new Error('network timeout'))).toBe(
      undefined,
    );
    expect(
      extractTrpcClientErrorData(new TRPCClientError('Unshaped transport err')),
    ).toBeUndefined();
  });

  it('validates invalid options eagerly with RangeError and does not re-export upstream packages', () => {
    expect(() => createNestTrpcClient({url: ''})).toThrow(RangeError);
    expect(() => createNestTrpcClient({url: '   '})).toThrow(RangeError);
    expect(() =>
      createNestTrpcClient({
        links: [] as unknown as readonly [TRPCLink<UpstreamRouter>],
      }),
    ).toThrow(RangeError);
    expect(() => {
      validateNestTrpcClientOptions({
        url: 'http://upstream.internal/trpc',
        batch: {maxItems: 0},
      });
    }).toThrow(RangeError);
    expect(() => {
      validateNestTrpcClientOptions({
        url: 'http://upstream.internal/trpc',
        batch: {maxItems: 1.5},
      });
    }).toThrow(RangeError);
    expect(() => {
      validateNestTrpcClientOptions({
        url: 'http://upstream.internal/trpc',
        batch: {maxURLLength: 0},
      });
    }).toThrow(RangeError);
    expect(() => {
      validateNestTrpcClientOptions({
        url: 'http://upstream.internal/trpc',
        batch: {maxURLLength: Number.NaN},
      });
    }).toThrow(RangeError);
    expect(() => {
      validateNestTrpcClientOptions({
        url: 'http://upstream.internal/trpc',
        batch: {maxURLLength: Number.POSITIVE_INFINITY},
      });
    }).toThrow(RangeError);
    expect(() => {
      validateNestTrpcClientOptions({
        url: 'http://upstream.internal/trpc',
        batch: {maxURLLength: 1.5},
      });
    }).toThrow(RangeError);
    expect(() => {
      validateNestTrpcClientOptions({
        url: 'http://upstream.internal/trpc',
        batch: null as unknown as boolean,
      });
    }).toThrow(RangeError);

    expect('createNestTrpcClient' in clientExports).toBe(true);
    expect('TrpcClientModule' in clientExports).toBe(true);
    expect('BaseError' in clientExports).toBe(false);
    expect('REQUEST_ID_HEADER' in clientExports).toBe(false);
    expect('stubQuery' in clientExports).toBe(false);
    expect('createTRPCClient' in clientExports).toBe(false);
  });
});
