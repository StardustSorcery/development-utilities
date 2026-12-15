import 'reflect-metadata';
import type {Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {Injectable, Module} from '@nestjs/common';
import {HttpAdapterHost} from '@nestjs/core';
import {Test} from '@nestjs/testing';
import {
  notImplemented,
  type InferRouterHandlers,
} from '@stardustsorcery/lib-trpc';
import {createTRPCClient, httpBatchLink, routerType} from '@trpc/client';
import {initTRPC} from '@trpc/server';
import type {CreateExpressContextOptions} from '@trpc/server/adapters/express';
import {z} from 'zod';
import type {TrpcContextFactory} from './trpc-module.options.js';
import {TrpcModule} from './trpc.module.js';

interface TestContext {
  readonly caller: string;
}

function readHeader(
  value: string | string[] | undefined,
  fallback: string,
): string {
  if (Array.isArray(value)) {
    return value[0] ?? fallback;
  }
  return value ?? fallback;
}

const t = initTRPC.context<TestContext>().create({allowOutsideOfServer: true});

const usersStubRouter = t.router({
  create: t.procedure
    .input(z.object({name: z.string().min(1)}))
    .output(z.object({id: z.string(), name: z.string(), createdBy: z.string()}))
    .mutation(notImplemented),
});

const testStubRouter = t.router({
  health: t.procedure
    .output(z.object({ok: z.boolean(), caller: z.string()}))
    .query(notImplemented),
  users: usersStubRouter,
});

type TestRouter = typeof testStubRouter;
type TestHandlers = InferRouterHandlers<TestRouter>;
type UsersHandlers = InferRouterHandlers<typeof usersStubRouter>;

@Injectable()
class GreetingService {
  prefix(name: string): string {
    return `user:${name}`;
  }
}

@Injectable()
class SingleHandler implements TestHandlers {
  constructor(private readonly greeting: GreetingService) {}

  health({ctx}: {ctx: TestContext}) {
    return {ok: true, caller: ctx.caller};
  }

  readonly users: UsersHandlers = {
    create: ({input, ctx}) => ({
      id: this.greeting.prefix(input.name),
      name: input.name,
      createdBy: ctx.caller,
    }),
  };
}

@Injectable()
class HealthHandler {
  health({ctx}: {ctx: TestContext}) {
    return {ok: true, caller: `split:${ctx.caller}`};
  }
}

@Injectable()
class UsersHandler implements UsersHandlers {
  constructor(private readonly greeting: GreetingService) {}

  create({input, ctx}: {input: {name: string}; ctx: TestContext}) {
    return {
      id: this.greeting.prefix(input.name),
      name: input.name,
      createdBy: `split:${ctx.caller}`,
    };
  }
}

@Injectable()
class HeaderContextFactory implements TrpcContextFactory<TestContext> {
  createContext({req}: CreateExpressContextOptions): TestContext {
    return {caller: readHeader(req.headers['x-caller'], 'default')};
  }
}

describe('TrpcModule', () => {
  it('mounts GET queries and POST mutations using a single @Injectable() handler class', async () => {
    @Module({
      imports: [
        TrpcModule.register({
          path: '/trpc',
          router: testStubRouter,
          createContext: ({req}) => ({
            caller: readHeader(req.headers['x-caller'], 'anon'),
          }),
          handlers: SingleHandler,
        }),
      ],
      providers: [GreetingService, SingleHandler],
    })
    class SingleAppModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [SingleAppModule],
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.listen(0);
    const server = app.getHttpServer() as Server;
    const {port} = server.address() as AddressInfo;

    try {
      const client = createTRPCClient({
        router: routerType<TestRouter>(),
        links: [
          httpBatchLink({
            url: `http://127.0.0.1:${String(port)}/trpc`,
            headers: () => ({'x-caller': 'single-test'}),
          }),
        ],
      });

      await expect(client.health.query()).resolves.toEqual({
        ok: true,
        caller: 'single-test',
      });
      await expect(
        client.users.create.mutate({name: 'alice'}),
      ).resolves.toEqual({
        id: 'user:alice',
        name: 'alice',
        createdBy: 'single-test',
      });
    } finally {
      await app.close();
    }
  });

  it('supports composite sub-router handlers via useFactory + inject and registerAsync with TrpcContextFactory', async () => {
    const errors: string[] = [];

    @Module({
      imports: [
        TrpcModule.registerAsync({
          useFactory: () => ({
            path: 'custom-trpc/',
            router: testStubRouter,
            contextFactory: HeaderContextFactory,
            handlers: {
              useFactory: (
                healthHandler: HealthHandler,
                usersHandler: UsersHandler,
              ) => ({
                health: opts => healthHandler.health(opts),
                users: usersHandler,
              }),
              inject: [HealthHandler, UsersHandler],
            },
            onError: ({error, path}) => {
              errors.push(`${path ?? 'unknown'}:${error.code}`);
            },
          }),
        }),
      ],
      providers: [
        GreetingService,
        HealthHandler,
        UsersHandler,
        HeaderContextFactory,
      ],
    })
    class SplitAppModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [SplitAppModule],
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.listen(0);
    const server = app.getHttpServer() as Server;
    const {port} = server.address() as AddressInfo;

    try {
      const client = createTRPCClient({
        router: routerType<TestRouter>(),
        links: [
          httpBatchLink({
            url: `http://127.0.0.1:${String(port)}/custom-trpc`,
            headers: () => ({'x-caller': 'async-test'}),
          }),
        ],
      });

      await expect(client.health.query()).resolves.toEqual({
        ok: true,
        caller: 'split:async-test',
      });
      await expect(client.users.create.mutate({name: 'bob'})).resolves.toEqual({
        id: 'user:bob',
        name: 'bob',
        createdBy: 'split:async-test',
      });

      await expect(client.users.create.mutate({name: ''})).rejects.toThrow();
      expect(errors).toContain('users.create:BAD_REQUEST');
    } finally {
      await app.close();
    }
  });

  it('supports plain handler objects with default context and skips mounting without an HTTP adapter', async () => {
    const statelessT = initTRPC.create({allowOutsideOfServer: true});
    const pingRouter = statelessT.router({
      ping: statelessT.procedure
        .output(z.object({pong: z.boolean()}))
        .query(notImplemented),
    });

    const moduleRef = await Test.createTestingModule({
      imports: [
        TrpcModule.register({
          router: pingRouter,
          handlers: {
            ping: () => ({pong: true}),
          },
        }),
      ],
    }).compile();

    await expect(moduleRef.init()).resolves.toBeDefined();
    await moduleRef.close();
  });

  it('throws a descriptive error when initialized with a non-Express HTTP adapter', async () => {
    const statelessT = initTRPC.create({allowOutsideOfServer: true});
    const pingRouter = statelessT.router({
      ping: statelessT.procedure.output(z.string()).query(notImplemented),
    });

    const moduleRef = await Test.createTestingModule({
      imports: [
        TrpcModule.register({
          router: pingRouter,
          handlers: {ping: () => 'ok'},
        }),
      ],
    })
      .overrideProvider(HttpAdapterHost)
      .useValue({
        httpAdapter: {
          getType: () => 'fastify',
        },
      })
      .compile();

    await expect(moduleRef.init()).rejects.toThrow(
      'TrpcModule requires the Express HTTP adapter, but received "fastify".',
    );
  });
});
