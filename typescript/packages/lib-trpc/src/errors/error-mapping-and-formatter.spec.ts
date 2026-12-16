import {
  BaseError,
  ConflictError,
  ForbiddenError,
  InternalError,
  PreconditionFailedError,
  RateLimitError,
  ResourceNotFoundError,
  ServiceUnavailableError,
  TimeoutError,
  UnauthorizedError,
  UnprocessableError,
  UpstreamError,
  ValidationError,
} from '@stardustsorcery/lib-common';
import {initTRPC, TRPCError} from '@trpc/server';
import {fetchRequestHandler} from '@trpc/server/adapters/fetch';
import {beforeEach, describe, expect, it} from 'vitest';
import {z} from 'zod';
import {implementRouter} from '../contract/implement-router.js';
import {stubMutation, stubQuery} from '../contract/stub-procedures.js';
import {
  createMappedTrpcError,
  createTrpcErrorFormatter,
  isServerTrpcErrorCode,
  isStandardTrpcErrorData,
  toTrpcError,
  type StandardTrpcErrorShape,
} from './index.js';

class DuplicateTaskTitleError extends ConflictError {
  override readonly name = 'DuplicateTaskTitleError';
  constructor(title: string) {
    super(`A task with title '${title}' already exists`, {
      code: 'DUPLICATE_TASK_TITLE',
    });
  }
}

class UnclassifiedSecretError extends BaseError {
  override readonly name = 'UnclassifiedSecretError';
  constructor(secretDetail: string) {
    super(secretDetail, {retryable: true});
  }
}

interface WireEnvelope {
  readonly error?: StandardTrpcErrorShape;
}

describe('toTrpcError, isServerTrpcErrorCode & createTrpcErrorFormatter', () => {
  it.each([
    [new ValidationError('Invalid'), 'BAD_REQUEST', false],
    [new UnprocessableError('Rule failed'), 'UNPROCESSABLE_CONTENT', false],
    [new UnauthorizedError('No auth'), 'UNAUTHORIZED', false],
    [new ForbiddenError('Denied'), 'FORBIDDEN', false],
    [new ResourceNotFoundError('Missing'), 'NOT_FOUND', false],
    [new DuplicateTaskTitleError('Ship'), 'CONFLICT', false],
    [new PreconditionFailedError('ETag'), 'PRECONDITION_FAILED', false],
    [new RateLimitError('Slow down'), 'TOO_MANY_REQUESTS', false],
    [new TimeoutError('DB timeout'), 'GATEWAY_TIMEOUT', true],
    [new UpstreamError('RPC down'), 'BAD_GATEWAY', true],
    [new ServiceUnavailableError('Failover'), 'SERVICE_UNAVAILABLE', true],
    [new InternalError('Secret broken'), 'INTERNAL_SERVER_ERROR', true],
  ] as const)(
    'maps %o -> %s (isServer=%s)',
    (domainError, expectedCode, expectedServer) => {
      const mapped = toTrpcError(domainError);
      expect(mapped.code).toBe(expectedCode);
      expect(mapped.cause).toBe(domainError);
      expect(isServerTrpcErrorCode(expectedCode)).toBe(expectedServer);
    },
  );

  it('passes through existing TRPCError, invokes customMapper, and fails closed on unknown values', () => {
    const existing = new TRPCError({code: 'FORBIDDEN', message: 'Denied'});
    expect(toTrpcError(existing)).toBe(existing);

    class CustomForbidden extends Error {}
    const customMapped = toTrpcError(new CustomForbidden('No role'), err =>
      err instanceof CustomForbidden
        ? createMappedTrpcError({
            code: 'FORBIDDEN',
            message: err.message,
            appCode: 'CUSTOM_FORBIDDEN',
            expose: true,
            cause: err,
          })
        : undefined,
    );
    expect(customMapped.code).toBe('FORBIDDEN');

    expect(toTrpcError(new Error('raw db secret')).code).toBe(
      'INTERNAL_SERVER_ERROR',
    );
    expect(toTrpcError('boom').code).toBe('INTERNAL_SERVER_ERROR');
  });

  describe('HTTP wire formatting & 5xx masking', () => {
    interface ReqCtx {
      readonly requestId?: string;
    }

    const t = initTRPC.context<ReqCtx>().create({
      allowOutsideOfServer: true,
      errorFormatter: createTrpcErrorFormatter<ReqCtx>(),
    });

    const contract = t.router({
      throwCase: stubQuery(
        t.procedure.input(z.object({kind: z.string()})).output(z.string()),
      ),
      badOutput: stubQuery(t.procedure.output(z.object({id: z.uuid()}))),
      validateInput: stubMutation(
        t.procedure
          .input(z.object({title: z.string().trim().min(3)}))
          .output(z.object({ok: z.boolean()})),
      ),
    });

    const serverErrors: {
      path: string | undefined;
      message: string;
      code: string;
    }[] = [];

    const router = implementRouter(contract, {
      throwCase: ({input}) => {
        switch (input.kind) {
          case 'raw500':
            throw new Error('postgres://admin:super-secret@10.0.1.9:5432/app');
          case 'unclassified500':
            throw new UnclassifiedSecretError(
              'Read replica 10.0.4.12 unavailable',
            );
          case 'upstream502':
            throw new UpstreamError('Gateway 10.0.9.2 ECONNRESET');
          case 'unavailable503':
            throw new ServiceUnavailableError('Failover on node-03', {
              retryAfterSeconds: 45,
            });
          case 'exposed503':
            throw new ServiceUnavailableError(
              'Scheduled maintenance until 03:00 UTC',
              {expose: true, retryAfterSeconds: 120},
            );
          case 'mappedExposed503':
            throw createMappedTrpcError({
              code: 'SERVICE_UNAVAILABLE',
              message: 'Planned upgrade window in progress',
              expose: true,
              retryable: true,
              retryAfterSeconds: 90,
            });
          case 'timeout504':
            throw new TimeoutError('SELECT * timed out on replica-2');
          case 'notFound404':
            throw new ResourceNotFoundError('Task', 'task-99');
          case 'conflict409':
            throw new DuplicateTaskTitleError('Release');
          case 'masked401':
            throw new UnauthorizedError('JWT kid=2026 signature mismatch', {
              expose: false,
              publicMessage: 'Authentication required',
            });
          case 'domain422':
            throw new UnprocessableError('End date precedes start date', {
              issues: [{path: 'endDate', message: 'Must follow startDate'}],
            });
          case 'rateLimit429':
            throw new RateLimitError('Quota exceeded', {retryAfterSeconds: 20});
          default:
            return 'ok';
        }
      },
      badOutput: () => ({id: 'not-a-uuid'}),
      validateInput: () => ({ok: true}),
    });

    async function callWire(
      urlPath: string,
      opts: {method?: 'GET' | 'POST'; body?: unknown; requestId?: string} = {},
    ): Promise<{status: number; payload: WireEnvelope}> {
      const response = await fetchRequestHandler({
        endpoint: '/trpc',
        req: new Request(`http://localhost/trpc/${urlPath}`, {
          method: opts.method ?? 'GET',
          headers: {'content-type': 'application/json'},
          ...(opts.body !== undefined ? {body: JSON.stringify(opts.body)} : {}),
        }),
        router,
        createContext: () =>
          opts.requestId !== undefined ? {requestId: opts.requestId} : {},
        onError: ({error, path}) => {
          serverErrors.push({path, message: error.message, code: error.code});
        },
      });
      return {
        status: response.status,
        payload: (await response.json()) as WireEnvelope,
      };
    }

    beforeEach(() => {
      serverErrors.length = 0;
    });

    it.each([
      [
        'raw500',
        500,
        'INTERNAL_SERVER_ERROR',
        'INTERNAL_ERROR',
        'Internal server error',
        false,
        undefined,
        'super-secret',
      ],
      [
        'unclassified500',
        500,
        'INTERNAL_SERVER_ERROR',
        'INTERNAL_ERROR',
        'Internal server error',
        true,
        undefined,
        '10.0.4.12',
      ],
      [
        'upstream502',
        502,
        'BAD_GATEWAY',
        'UPSTREAM_ERROR',
        'Upstream service error',
        true,
        undefined,
        '10.0.9.2',
      ],
      [
        'unavailable503',
        503,
        'SERVICE_UNAVAILABLE',
        'SERVICE_UNAVAILABLE',
        'Service temporarily unavailable',
        true,
        45,
        'node-03',
      ],
      [
        'timeout504',
        504,
        'GATEWAY_TIMEOUT',
        'TIMEOUT',
        'Operation timed out',
        true,
        undefined,
        'replica-2',
      ],
    ] as const)(
      'masks 5xx %s (%i) on the wire while keeping unmasked details in server onError',
      async (
        kind,
        status,
        code,
        appCode,
        wireMsg,
        retryable,
        retryAfterSeconds,
        secretSubstring,
      ) => {
        const inputParam = encodeURIComponent(JSON.stringify({kind}));
        const res = await callWire(`throwCase?input=${inputParam}`, {
          requestId: 'req-5xx',
        });

        expect(res.status).toBe(status);
        expect(res.payload.error?.message).toBe(wireMsg);
        expect(JSON.stringify(res.payload)).not.toContain(secretSubstring);
        expect(res.payload.error?.data).toEqual({
          code,
          httpStatus: status,
          path: 'throwCase',
          appCode,
          requestId: 'req-5xx',
          retryable,
          ...(retryAfterSeconds !== undefined ? {retryAfterSeconds} : {}),
        });
        expect(serverErrors[0]?.message).toContain(secretSubstring);
      },
    );

    it('honors explicit expose: true on 5xx errors and masks 500 output contract violations', async () => {
      for (const [kind, expectedMsg, retryAfterSeconds] of [
        ['exposed503', 'Scheduled maintenance until 03:00 UTC', 120],
        ['mappedExposed503', 'Planned upgrade window in progress', 90],
      ] as const) {
        const inputParam = encodeURIComponent(JSON.stringify({kind}));
        const res = await callWire(`throwCase?input=${inputParam}`, {
          requestId: 'req-maint',
        });
        expect(res.status).toBe(503);
        expect(res.payload.error?.message).toBe(expectedMsg);
        expect(res.payload.error?.data.retryAfterSeconds).toBe(
          retryAfterSeconds,
        );
      }

      const out500 = await callWire('badOutput');
      expect(out500.status).toBe(500);
      expect(out500.payload.error?.message).toBe('Internal server error');
      expect(out500.payload.error?.data.errors).toBeUndefined();
      expect(out500.payload.error?.data.stack).toBeUndefined();
    });

    it('formats 4xx BaseErrors, input validation issues, and sanitizes requestId', async () => {
      const val400 = await callWire('validateInput', {
        method: 'POST',
        body: {title: ' '},
        requestId: 'req-400',
      });
      expect(val400.status).toBe(400);
      expect(val400.payload.error?.message).toBe('Input validation failed');
      expect(val400.payload.error?.data).toEqual({
        code: 'BAD_REQUEST',
        httpStatus: 400,
        path: 'validateInput',
        appCode: 'VALIDATION_FAILED',
        requestId: 'req-400',
        retryable: false,
        errors: [{path: 'title', message: expect.any(String) as string}],
      });

      const nf = await callWire(
        `throwCase?input=${encodeURIComponent(JSON.stringify({kind: 'notFound404'}))}`,
        {requestId: 'bad\r\nid'},
      );
      expect(nf.status).toBe(404);
      expect(nf.payload.error?.message).toBe("Task 'task-99' was not found");
      expect(nf.payload.error?.data.requestId).toBeUndefined();

      const conflict = await callWire(
        `throwCase?input=${encodeURIComponent(JSON.stringify({kind: 'conflict409'}))}`,
        {requestId: 'req-409'},
      );
      expect(conflict.status).toBe(409);
      expect(conflict.payload.error?.data.appCode).toBe('DUPLICATE_TASK_TITLE');

      const masked401 = await callWire(
        `throwCase?input=${encodeURIComponent(JSON.stringify({kind: 'masked401'}))}`,
      );
      expect(masked401.status).toBe(401);
      expect(masked401.payload.error?.message).toBe('Authentication required');
      expect(JSON.stringify(masked401.payload)).not.toContain('kid=2026');

      const domain422 = await callWire(
        `throwCase?input=${encodeURIComponent(JSON.stringify({kind: 'domain422'}))}`,
      );
      expect(domain422.status).toBe(422);
      expect(domain422.payload.error?.data.errors).toEqual([
        {path: 'endDate', message: 'Must follow startDate'},
      ]);

      const rl429 = await callWire(
        `throwCase?input=${encodeURIComponent(JSON.stringify({kind: 'rateLimit429'}))}`,
      );
      expect(rl429.status).toBe(429);
      expect(rl429.payload.error?.data.retryAfterSeconds).toBe(20);
    });

    it('supports custom resolveRequestId and includeStack: true opt-in', () => {
      const devFormatter = createTrpcErrorFormatter({
        includeStack: true,
        resolveRequestId: () => 'als-req-777',
      });
      const formatted = devFormatter({
        error: new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: 'secret',
        }),
        type: 'query',
        path: 'health',
        input: undefined,
        ctx: undefined,
        shape: {
          message: 'secret',
          code: -32603,
          data: {
            code: 'INTERNAL_SERVER_ERROR',
            httpStatus: 500,
            path: 'health',
          },
        },
      });

      expect(formatted.message).toBe('Internal server error');
      expect(formatted.data.requestId).toBe('als-req-777');
      expect(formatted.data.stack).toContain('TRPCError');
      expect(isStandardTrpcErrorData(formatted.data)).toBe(true);
    });

    it('validates StandardTrpcErrorData shapes strictly via isStandardTrpcErrorData', () => {
      expect(
        isStandardTrpcErrorData({
          code: 'NOT_FOUND',
          httpStatus: 404,
          path: 'tasks.getById',
          appCode: 'RESOURCE_NOT_FOUND',
          requestId: 'req-404',
          retryable: false,
        }),
      ).toBe(true);

      expect(
        isStandardTrpcErrorData({
          code: 'BAD_REQUEST',
          httpStatus: 400,
          retryAfterSeconds: 30,
          stack: 'Error: Invalid',
          errors: [
            {path: 'title', message: 'Required'},
            {message: 'Root issue'},
          ],
        }),
      ).toBe(true);

      for (const invalid of [
        null,
        undefined,
        'NOT_FOUND',
        404,
        [],
        {},
        {code: 'UNKNOWN_TRPC_CODE', httpStatus: 400},
        {code: 'toString', httpStatus: 400},
        {code: 'BAD_REQUEST', httpStatus: '400'},
        {code: 'BAD_REQUEST', httpStatus: 400.5},
        {code: 'BAD_REQUEST', httpStatus: 99},
        {code: 'BAD_REQUEST', httpStatus: 600},
        {code: 'BAD_REQUEST', httpStatus: 400, path: 123},
        {code: 'BAD_REQUEST', httpStatus: 400, stack: false},
        {code: 'BAD_REQUEST', httpStatus: 400, appCode: 42},
        {code: 'BAD_REQUEST', httpStatus: 400, requestId: null},
        {code: 'BAD_REQUEST', httpStatus: 400, retryable: 'yes'},
        {code: 'BAD_REQUEST', httpStatus: 400, retryAfterSeconds: Number.NaN},
        {code: 'BAD_REQUEST', httpStatus: 400, errors: 'not-an-array'},
        {code: 'BAD_REQUEST', httpStatus: 400, errors: [null]},
        {code: 'BAD_REQUEST', httpStatus: 400, errors: [{path: 'a'}]},
        {
          code: 'BAD_REQUEST',
          httpStatus: 400,
          errors: [{path: 1, message: 'bad path'}],
        },
      ]) {
        expect(isStandardTrpcErrorData(invalid)).toBe(false);
      }
    });
  });
});
