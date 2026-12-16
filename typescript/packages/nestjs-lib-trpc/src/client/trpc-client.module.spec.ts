import {Injectable, Module} from '@nestjs/common';
import {Test} from '@nestjs/testing';
import {REQUEST_ID_HEADER} from '@stardustsorcery/lib-common';
import {implementRouter, stubQuery} from '@stardustsorcery/lib-trpc';
import {
  httpLink,
  getUntypedClient,
  localLink,
  type TRPCClient,
} from '@trpc/client';
import {initTRPC} from '@trpc/server';
import {fetchRequestHandler} from '@trpc/server/adapters/fetch';
import {AsyncLocalStorage} from 'node:async_hooks';
import {describe, expect, it} from 'vitest';
import {z} from 'zod';
import {
  InjectTrpcClient,
  TRPC_CLIENT_TOKEN,
  TrpcClientModule,
  createTrpcClientToken,
  resolveClientInjectionToken,
  type NestTrpcClientOptions,
  type TrpcClientOptionsFactory,
} from '../index.js';

interface ServiceCtx {
  readonly requestId?: string;
}

const t = initTRPC.context<ServiceCtx>().create({allowOutsideOfServer: true});

const usersContract = t.router({
  getUser: stubQuery(
    t.procedure.input(z.object({userId: z.string()})).output(
      z.object({
        service: z.literal('users'),
        userId: z.string(),
        requestId: z.string().nullable(),
      }),
    ),
  ),
});
type UsersRouter = typeof usersContract;

const billingContract = t.router({
  getInvoice: stubQuery(
    t.procedure.input(z.object({invoiceId: z.string()})).output(
      z.object({
        service: z.literal('billing'),
        invoiceId: z.string(),
        requestId: z.string().nullable(),
      }),
    ),
  ),
});
type BillingRouter = typeof billingContract;

const usersRouter = implementRouter<UsersRouter, ServiceCtx>(usersContract, {
  getUser: ({input, ctx}) => ({
    service: 'users',
    userId: input.userId,
    requestId: ctx.requestId ?? null,
  }),
});

const billingRouter = implementRouter<BillingRouter, ServiceCtx>(
  billingContract,
  {
    getInvoice: ({input, ctx}) => ({
      service: 'billing',
      invoiceId: input.invoiceId,
      requestId: ctx.requestId ?? null,
    }),
  },
);

type TrpcFetchFn = NonNullable<Parameters<typeof httpLink>[0]['fetch']>;

function createRouterFetch(router: UsersRouter | BillingRouter): TrpcFetchFn {
  return (async (
    input: Parameters<typeof globalThis.fetch>[0],
    init?: Parameters<typeof globalThis.fetch>[1],
  ) => {
    const req = new Request(input, init);
    return fetchRequestHandler({
      endpoint: '/trpc',
      req,
      router,
      createContext: ({req: incoming}) => ({
        requestId: incoming.headers.get(REQUEST_ID_HEADER) ?? undefined,
      }),
    });
  }) as TrpcFetchFn;
}

const USERS_TRPC = createTrpcClientToken('users');
const BILLING_TRPC = createTrpcClientToken('billing');

describe('TrpcClientModule, tokens & @InjectTrpcClient', () => {
  it('creates deterministic named tokens and rejects blank token names', () => {
    expect(createTrpcClientToken('  users  ')).toBe(USERS_TRPC);
    expect(USERS_TRPC).not.toBe(BILLING_TRPC);
    expect(resolveClientInjectionToken(undefined)).toBe(TRPC_CLIENT_TOKEN);
    expect(resolveClientInjectionToken('CUSTOM_STR_TOKEN')).toBe(
      'CUSTOM_STR_TOKEN',
    );

    expect(() => createTrpcClientToken('')).toThrow(RangeError);
    expect(() => createTrpcClientToken('   ')).toThrow(RangeError);
    expect(() => resolveClientInjectionToken('   ')).toThrow(RangeError);
    expect(() => InjectTrpcClient('')).toThrow(RangeError);
  });

  it('registers default and multiple named global clients synchronously without DI collisions', async () => {
    const als = new AsyncLocalStorage<{readonly requestId: string}>();

    expect(() => TrpcClientModule.register({url: '   '})).toThrow(RangeError);

    @Injectable()
    class CheckoutOrchestrator {
      @InjectTrpcClient()
      private readonly defaultUsersClient!: TRPCClient<UsersRouter>;

      constructor(
        @InjectTrpcClient(USERS_TRPC)
        private readonly usersClient: TRPCClient<UsersRouter>,
        @InjectTrpcClient(BILLING_TRPC)
        private readonly billingClient: TRPCClient<BillingRouter>,
      ) {}

      async loadSummary(userId: string, invoiceId: string) {
        const [fromDefault, user, invoice] = await Promise.all([
          this.defaultUsersClient.getUser.query({userId}),
          this.usersClient.getUser.query({userId}),
          this.billingClient.getInvoice.query({invoiceId}),
        ]);
        return {fromDefault, user, invoice};
      }
    }

    @Module({
      providers: [CheckoutOrchestrator],
      exports: [CheckoutOrchestrator],
    })
    class FeatureModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [
        TrpcClientModule.register<UsersRouter>({
          isGlobal: true,
          url: 'http://users.internal/trpc',
          fetch: createRouterFetch(usersRouter),
          resolveRequestId: () => als.getStore()?.requestId,
        }),
        TrpcClientModule.register<UsersRouter>({
          token: USERS_TRPC,
          isGlobal: true,
          url: 'http://users.internal/trpc',
          fetch: createRouterFetch(usersRouter),
          resolveRequestId: () => als.getStore()?.requestId,
        }),
        TrpcClientModule.register<BillingRouter>({
          token: BILLING_TRPC,
          isGlobal: true,
          url: 'http://billing.internal/trpc',
          fetch: createRouterFetch(billingRouter),
          resolveRequestId: () => als.getStore()?.requestId,
        }),
        FeatureModule,
      ],
    }).compile();

    const app = moduleRef.createNestApplication();
    app.enableShutdownHooks();
    await app.init();

    try {
      const orchestrator = app.get(CheckoutOrchestrator);
      expect(
        getUntypedClient(app.get<TRPCClient<UsersRouter>>(USERS_TRPC)),
      ).toBeDefined();
      const summary = await als.run({requestId: 'req-multi-client-77'}, () =>
        orchestrator.loadSummary('u-10', 'inv-20'),
      );

      expect(summary).toEqual({
        fromDefault: {
          service: 'users',
          userId: 'u-10',
          requestId: 'req-multi-client-77',
        },
        user: {
          service: 'users',
          userId: 'u-10',
          requestId: 'req-multi-client-77',
        },
        invoice: {
          service: 'billing',
          invoiceId: 'inv-20',
          requestId: 'req-multi-client-77',
        },
      });
    } finally {
      await app.close();
    }
  });

  it('supports registerAsync (useFactory, useClass, useExisting) across multiple concurrent global clients and enforces single async strategy', async () => {
    expect(() => TrpcClientModule.registerAsync({})).toThrow(
      'TrpcClientModule.registerAsync requires exactly one of "useFactory", "useClass", or "useExisting".',
    );

    const ENDPOINTS_TOKEN = Symbol('ENDPOINTS_TOKEN');

    @Module({
      providers: [
        {
          provide: ENDPOINTS_TOKEN,
          useValue: {
            usersUrl: 'http://users.async/trpc',
            billingUrl: 'http://billing.async/trpc',
          },
        },
      ],
      exports: [ENDPOINTS_TOKEN],
    })
    class EndpointsConfigModule {}

    @Injectable()
    class BillingClientOptionsFactory implements TrpcClientOptionsFactory<BillingRouter> {
      createTrpcClientOptions(): NestTrpcClientOptions<BillingRouter> {
        return {
          url: 'http://billing.class/trpc',
          fetch: createRouterFetch(billingRouter),
          resolveRequestId: () => 'req-from-use-class',
        };
      }
    }

    @Injectable()
    class LocalUsersClientOptionsFactory implements TrpcClientOptionsFactory<UsersRouter> {
      createTrpcClientOptions(): Promise<NestTrpcClientOptions<UsersRouter>> {
        return Promise.resolve({
          links: [
            localLink({
              router: usersRouter,
              createContext: () =>
                Promise.resolve({requestId: 'req-from-use-existing'}),
            }),
          ],
        });
      }
    }

    @Module({
      providers: [LocalUsersClientOptionsFactory],
      exports: [LocalUsersClientOptionsFactory],
    })
    class ExistingFactoryHostModule {}

    expect(() =>
      TrpcClientModule.registerAsync<BillingRouter>({
        useFactory: () => ({url: 'http://billing.async/trpc'}),
        useClass: BillingClientOptionsFactory,
      }),
    ).toThrow(
      'TrpcClientModule.registerAsync requires exactly one of "useFactory", "useClass", or "useExisting".',
    );

    const LOCAL_USERS_TOKEN = 'LOCAL_USERS_TRPC';

    const moduleRef = await Test.createTestingModule({
      imports: [
        TrpcClientModule.registerAsync<UsersRouter>({
          token: USERS_TRPC,
          isGlobal: true,
          imports: [EndpointsConfigModule],
          inject: [ENDPOINTS_TOKEN],
          useFactory: (cfg: {readonly usersUrl: string}) => ({
            url: cfg.usersUrl,
            fetch: createRouterFetch(usersRouter),
            resolveRequestId: () => 'req-from-use-factory',
          }),
        }),
        TrpcClientModule.registerAsync<BillingRouter>({
          token: BILLING_TRPC,
          isGlobal: true,
          useClass: BillingClientOptionsFactory,
        }),
        TrpcClientModule.registerAsync<UsersRouter>({
          token: LOCAL_USERS_TOKEN,
          isGlobal: true,
          imports: [ExistingFactoryHostModule],
          useExisting: LocalUsersClientOptionsFactory,
        }),
      ],
    }).compile();

    await moduleRef.init();

    try {
      const usersClient = moduleRef.get<TRPCClient<UsersRouter>>(USERS_TRPC);
      const billingClient =
        moduleRef.get<TRPCClient<BillingRouter>>(BILLING_TRPC);
      const localUsersClient =
        moduleRef.get<TRPCClient<UsersRouter>>(LOCAL_USERS_TOKEN);

      const [u1, b1, uLocal] = await Promise.all([
        usersClient.getUser.query({userId: 'u-1'}),
        billingClient.getInvoice.query({invoiceId: 'inv-1'}),
        localUsersClient.getUser.query({userId: 'u-local'}),
      ]);

      expect(u1).toEqual({
        service: 'users',
        userId: 'u-1',
        requestId: 'req-from-use-factory',
      });
      expect(b1).toEqual({
        service: 'billing',
        invoiceId: 'inv-1',
        requestId: 'req-from-use-class',
      });
      expect(uLocal).toEqual({
        service: 'users',
        userId: 'u-local',
        requestId: 'req-from-use-existing',
      });
    } finally {
      await moduleRef.close();
    }
  });
});
