import type {Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Module,
  UnauthorizedException,
  type LoggerService,
  type Type,
} from '@nestjs/common';
import {HttpAdapterHost} from '@nestjs/core';
import type {NestExpressApplication} from '@nestjs/platform-express';
import {Test} from '@nestjs/testing';
import {
  ConflictError,
  InternalError,
  RateLimitError,
  ResourceNotFoundError,
  ServiceUnavailableError,
  ValidationError,
} from '@stardustsorcery/lib-common';
import {
  bindHandlerMethod,
  createMappedTrpcError,
  stubMutation,
  stubQuery,
  type InferRouterHandlers,
  type StandardTrpcErrorData,
} from '@stardustsorcery/lib-trpc';
import {
  HealthModule,
  RequestContextModule,
  RequestContextService,
} from '@stardustsorcery/nestjs-lib-appcore';
import {
  TRPCClientError,
  createTRPCClient,
  httpBatchLink,
  routerType,
  type TRPCClient,
  type TRPCLink,
} from '@trpc/client';
import {initTRPC, type AnyRouter, type TRPCError} from '@trpc/server';
import type {CreateExpressContextOptions} from '@trpc/server/adapters/express';
import request from 'supertest';
import {describe, expect, it} from 'vitest';
import {z} from 'zod';
import {
  TrpcModule,
  resolveTrpcMountPath,
  type TrpcContextFactory,
  type TrpcOptions,
  type TrpcOptionsFactory,
} from './index.js';

interface TestAppContext {
  readonly app: NestExpressApplication;
  readonly server: Server;
  readonly baseUrl: string;
  readonly createClient: <TRouter extends AnyRouter>(
    mountPath?: string,
    headers?: Record<string, string>,
  ) => TRPCClient<TRouter>;
}

async function withTrpcTestApp<T>(
  rootModule: Type<unknown>,
  runTest: (ctx: TestAppContext) => Promise<T>,
  configure?: (app: NestExpressApplication) => void,
): Promise<T> {
  const moduleRef = await Test.createTestingModule({
    imports: [rootModule],
  }).compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configure?.(app);
  await app.listen(0, '127.0.0.1');
  const server = app.getHttpServer();
  const {port} = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${String(port)}`;

  try {
    return await runTest({
      app,
      server,
      baseUrl,
      createClient: <TRouter extends AnyRouter>(
        mountPath = '/trpc',
        headers?: Record<string, string>,
      ) =>
        createTRPCClient({
          router: routerType<TRouter>(),
          links: [
            httpBatchLink<TestRouter>({
              url: `${baseUrl}${mountPath}`,
              ...(headers !== undefined ? {headers: () => headers} : {}),
            }) as unknown as TRPCLink<TRouter>,
          ],
        }),
    });
  } finally {
    await app.close();
  }
}

interface TestContext {
  readonly caller: string;
}

function readHeader(
  value: string | string[] | undefined,
  fallback: string,
): string {
  return (Array.isArray(value) ? value[0] : value) ?? fallback;
}

const t = initTRPC.context<TestContext>().create({allowOutsideOfServer: true});

const usersStubRouter = t.router({
  create: stubMutation(
    t.procedure
      .input(z.object({name: z.string().trim().min(1)}))
      .output(
        z.object({id: z.string(), name: z.string(), createdBy: z.string()}),
      ),
  ),
});

const testStubRouter = t.router({
  health: stubQuery(
    t.procedure.output(z.object({ok: z.boolean(), caller: z.string()})),
  ),
  users: usersStubRouter,
});

type TestRouter = typeof testStubRouter;
type TestHandlers = InferRouterHandlers<TestRouter>;
type UsersHandlers = InferRouterHandlers<typeof usersStubRouter>;

class DuplicateUserError extends ConflictError {
  override readonly name = 'DuplicateUserError';

  constructor(name: string) {
    super(`User '${name}' already exists`, {code: 'DUPLICATE_USER'});
  }
}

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
  private readonly tag = 'split';

  health({ctx}: {ctx: TestContext}) {
    return {ok: true, caller: `${this.tag}:${ctx.caller}`};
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
  describe('Module registration, DI resolution, and adapter lifecycle', () => {
    it('mounts GET queries and POST mutations via forRoot without requiring duplicate handler/contextFactory providers', async () => {
      @Module({
        providers: [GreetingService],
        exports: [GreetingService],
      })
      class CoreServiceModule {}

      @Module({
        imports: [
          TrpcModule.forRoot({
            imports: [CoreServiceModule],
            path: '/trpc',
            router: testStubRouter,
            contextFactory: HeaderContextFactory,
            handlers: SingleHandler,
          }),
        ],
      })
      class ZeroBoilerplateAppModule {}

      await withTrpcTestApp(
        ZeroBoilerplateAppModule,
        async ({createClient}) => {
          const client = createClient<TestRouter>('/trpc', {
            'x-caller': 'zero-dup',
          });

          await expect(client.health.query()).resolves.toEqual({
            ok: true,
            caller: 'zero-dup',
          });
          await expect(
            client.users.create.mutate({name: '  alice  '}),
          ).resolves.toEqual({
            id: 'user:alice',
            name: 'alice',
            createdBy: 'zero-dup',
          });
        },
      );
    });

    it('supports composite sub-router handlers via useFactory + bindHandlerMethod and forRootAsync (useFactory, useClass, useExisting)', async () => {
      const errors: string[] = [];
      const statelessT = initTRPC.create({allowOutsideOfServer: true});
      const echoRouter = statelessT.router({
        echo: stubQuery(statelessT.procedure.output(z.string())),
      });

      @Injectable()
      class ClassOptionsFactory implements TrpcOptionsFactory<
        typeof echoRouter
      > {
        createTrpcOptions(): TrpcOptions<typeof echoRouter> {
          return {
            path: '/trpc-class',
            router: echoRouter,
            handlers: {echo: () => 'class-ok'},
          };
        }
      }

      @Injectable()
      class ExistingOptionsFactory implements TrpcOptionsFactory<
        typeof echoRouter
      > {
        createTrpcOptions(): TrpcOptions<typeof echoRouter> {
          return {
            path: '/trpc-existing',
            router: echoRouter,
            handlers: {echo: () => 'existing-ok'},
          };
        }
      }

      @Module({
        providers: [ExistingOptionsFactory],
        exports: [ExistingOptionsFactory],
      })
      class ExistingFactoryHostModule {}

      @Module({
        imports: [
          TrpcModule.forRootAsync({
            useFactory: () => ({
              path: '  //custom-trpc//  ',
              router: testStubRouter,
              contextFactory: HeaderContextFactory,
              handlers: {
                useFactory: (
                  healthHandler: HealthHandler,
                  usersHandler: UsersHandler,
                ) => ({
                  health: bindHandlerMethod(healthHandler, 'health'),
                  users: usersHandler,
                }),
                inject: [HealthHandler, UsersHandler],
              },
              onError: ({error, path}) => {
                errors.push(`${path ?? 'unknown'}:${error.code}`);
              },
            }),
          }),
          TrpcModule.forRootAsync({useClass: ClassOptionsFactory}),
          TrpcModule.forRootAsync({
            imports: [ExistingFactoryHostModule],
            useExisting: ExistingOptionsFactory,
          }),
        ],
        providers: [
          GreetingService,
          HealthHandler,
          UsersHandler,
          HeaderContextFactory,
        ],
      })
      class AsyncVariantsAppModule {}

      await withTrpcTestApp(AsyncVariantsAppModule, async ({createClient}) => {
        const splitClient = createClient<TestRouter>('/custom-trpc', {
          'x-caller': 'async-test',
        });
        await expect(splitClient.health.query()).resolves.toEqual({
          ok: true,
          caller: 'split:async-test',
        });
        await expect(
          splitClient.users.create.mutate({name: 'bob'}),
        ).resolves.toEqual({
          id: 'user:bob',
          name: 'bob',
          createdBy: 'split:async-test',
        });
        await expect(
          splitClient.users.create.mutate({name: ''}),
        ).rejects.toThrow();
        expect(errors).toContain('users.create:BAD_REQUEST');

        await expect(
          createClient<typeof echoRouter>('/trpc-class').echo.query(),
        ).resolves.toBe('class-ok');
        await expect(
          createClient<typeof echoRouter>('/trpc-existing').echo.query(),
        ).resolves.toBe('existing-ok');
      });
    });

    it('supports standalone ApplicationContext without HTTP server and rejects non-Express adapters, invalid options, and mount collisions', async () => {
      const statelessT = initTRPC.create({allowOutsideOfServer: true});
      const pingRouter = statelessT.router({
        ping: stubQuery(statelessT.procedure.output(z.string())),
      });

      // Standalone ApplicationContext skips mounting cleanly
      const standaloneRef = await Test.createTestingModule({
        imports: [
          TrpcModule.forRoot({
            router: pingRouter,
            handlers: {ping: () => 'pong'},
          }),
        ],
      }).compile();
      await expect(standaloneRef.init()).resolves.toBeDefined();
      await standaloneRef.close();

      // Non-Express adapter fails fast
      const fastifyRef = await Test.createTestingModule({
        imports: [
          TrpcModule.forRoot({
            router: pingRouter,
            handlers: {ping: () => 'pong'},
          }),
        ],
      })
        .overrideProvider(HttpAdapterHost)
        .useValue({httpAdapter: {getType: () => 'fastify'}})
        .compile();
      await expect(fastifyRef.init()).rejects.toThrow(
        'TrpcModule requires the Express HTTP adapter, but received "fastify".',
      );

      // Invalid path / batch size / async option combinations fail eagerly
      for (const badPath of ['/', '/trpc/*', '/trpc/:version', '/trpc?foo=1']) {
        expect(() => resolveTrpcMountPath(badPath)).toThrow(RangeError);
      }
      expect(() =>
        TrpcModule.forRoot({
          path: '/',
          router: pingRouter,
          handlers: {ping: () => 'ok'},
        }),
      ).toThrow(RangeError);
      expect(() =>
        TrpcModule.forRoot({
          maxBatchSize: 0,
          router: pingRouter,
          handlers: {ping: () => 'ok'},
        }),
      ).toThrow(RangeError);
      expect(() => TrpcModule.forRootAsync({})).toThrow(
        'TrpcModule.forRootAsync requires exactly one of "useFactory", "useClass", or "useExisting".',
      );

      // Duplicate TrpcModule mount path collision
      const dupTrpcRef = await Test.createTestingModule({
        imports: [
          TrpcModule.forRoot({
            path: '/trpc',
            router: pingRouter,
            handlers: {ping: () => 'a'},
          }),
          TrpcModule.forRoot({
            path: 'trpc/',
            router: pingRouter,
            handlers: {ping: () => 'b'},
          }),
        ],
      }).compile();
      const dupTrpcApp = dupTrpcRef.createNestApplication();
      await expect(dupTrpcApp.init()).rejects.toThrow(
        'TrpcModule path "/trpc" is already mounted by TrpcModule on this Express instance.',
      );
      await dupTrpcApp.close();

      // HealthModule probe path collision via shared Express mount registry
      const healthConflictRef = await Test.createTestingModule({
        imports: [
          HealthModule.forRoot({livenessPath: '/livez'}),
          TrpcModule.forRoot({
            path: '/livez',
            router: pingRouter,
            handlers: {ping: () => 'a'},
          }),
        ],
      }).compile();
      const healthConflictApp = healthConflictRef.createNestApplication();
      await expect(healthConflictApp.init()).rejects.toThrow(
        'conflicts with a route already mounted by HealthModule on this Express instance',
      );
      await healthConflictApp.close();
    });
  });

  describe('Exception translation, 5xx secret masking, correlation RequestContext, and Express isolation', () => {
    it('translates BaseError & HttpException in context and procedures, masks 5xx messages/stacks, logs unredacted 5xx errors, and propagates requestId + Retry-After', async () => {
      class CustomDomainException extends Error {}

      interface ErrorScenarioContext {
        readonly actorId: string;
      }

      const errT = initTRPC
        .context<ErrorScenarioContext>()
        .create({allowOutsideOfServer: true});

      const scenarioSchema = z.enum([
        'ok',
        'not_found_base',
        'conflict_base',
        'validation_base',
        'rate_limit_base',
        'unavailable_base',
        'internal_base',
        'http_bad_request_pipe',
        'http_internal_secret',
        'raw_zod_in_service',
        'corrupt_output',
        'unexpected_secret_error',
        'custom_mapped',
      ]);

      const errorRouter = errT.router({
        runScenario: stubQuery(
          errT.procedure
            .input(
              z.object({
                scenario: scenarioSchema,
                label: z.string().min(2).default('ok'),
              }),
            )
            .output(
              z.object({
                id: z.uuid(),
                requestIdFromAls: z.string(),
              }),
            ),
        ),
      });

      const validUuid = '11111111-1111-4111-8111-111111111111';
      const loggedErrors: string[] = [];
      const recordedOnError: {
        path: string | undefined;
        code: string;
        serverMessage: string;
      }[] = [];

      const customLogger: LoggerService = {
        log: () => undefined,
        warn: () => undefined,
        error: (message: unknown) => {
          loggedErrors.push(String(message));
        },
      };

      @Injectable()
      class ScenarioUseCase {
        constructor(
          private readonly requestContextService: RequestContextService,
        ) {}

        execute(scenario: z.output<typeof scenarioSchema>) {
          const requestIdFromAls =
            this.requestContextService.getRequestId() ?? 'missing';

          switch (scenario) {
            case 'ok':
              return {id: validUuid, requestIdFromAls};
            case 'not_found_base':
              throw new ResourceNotFoundError('User', 'u-404');
            case 'conflict_base':
              throw new DuplicateUserError('alice');
            case 'validation_base':
              throw new ValidationError('Domain validation failed', {
                issues: [{path: 'email', message: 'Domain blacklisted'}],
              });
            case 'rate_limit_base':
              throw new RateLimitError('Quota exceeded', {
                retryAfterSeconds: 30,
              });
            case 'unavailable_base':
              throw new ServiceUnavailableError(
                'Primary DB node-02 down for maintenance',
                {retryAfterSeconds: 15},
              );
            case 'internal_base':
              throw new InternalError(
                'KMS key arn:aws:kms:secret-key-99 decryption failed',
              );
            case 'http_bad_request_pipe':
              throw new BadRequestException([
                'fieldA is invalid',
                'fieldB is required',
              ]);
            case 'http_internal_secret':
              throw new InternalServerErrorException(
                'redis://:SuperSecretRedisPass@10.0.0.5:6379 ETIMEDOUT',
              );
            case 'raw_zod_in_service':
              z.object({internalDbColumn: z.uuid()}).parse({
                internalDbColumn: 'corrupted',
              });
              return {id: validUuid, requestIdFromAls};
            case 'corrupt_output':
              return {id: 'not-a-valid-uuid', requestIdFromAls};
            case 'unexpected_secret_error':
              throw new Error(
                'postgres://admin:UltraSecretDbPassword@prod-db:5432/core',
              );
            case 'custom_mapped':
              throw new CustomDomainException('internal payment ledger locked');
          }
        }
      }

      @Injectable()
      class AuthContextFactory implements TrpcContextFactory<ErrorScenarioContext> {
        createContext({
          req,
        }: CreateExpressContextOptions): ErrorScenarioContext {
          const auth = req.headers.authorization;
          if (auth === 'Bearer expired') {
            throw new UnauthorizedException('Access token has expired');
          }
          if (auth === 'Bearer crash') {
            throw new Error('auth-db-secret-password-leaked');
          }
          return {actorId: 'user-1'};
        }
      }

      @Module({
        imports: [
          RequestContextModule.forRoot(),
          TrpcModule.forRoot({
            router: errorRouter,
            contextFactory: AuthContextFactory,
            handlers: {
              useFactory: (useCase: ScenarioUseCase) => ({
                runScenario: ({input}) => useCase.execute(input.scenario),
              }),
              inject: [ScenarioUseCase],
            },
            mapError: err =>
              err instanceof CustomDomainException
                ? createMappedTrpcError({
                    code: 'PRECONDITION_FAILED',
                    message: err.message,
                    cause: err,
                    appCode: 'LEDGER_LOCKED',
                    expose: true,
                    publicMessage: 'Ledger is temporarily locked',
                  })
                : undefined,
            logger: customLogger,
            onError: ({error, path}) => {
              recordedOnError.push({
                path,
                code: error.code,
                serverMessage: error.message,
              });
            },
          }),
        ],
        providers: [ScenarioUseCase, AuthContextFactory],
      })
      class SecurityTestModule {}

      await withTrpcTestApp(
        SecurityTestModule,
        async ({server, createClient}) => {
          const queryUrl = (scenario: string) =>
            `/trpc/runScenario?input=${encodeURIComponent(JSON.stringify({scenario}))}`;

          // 1. Correlation ID propagation into AsyncLocalStorage UseCase + X-Request-Id response echo
          const okRes = await request(server)
            .get(queryUrl('ok'))
            .set('x-request-id', 'req-valid-correlation-01')
            .expect(200);
          expect(okRes.headers['x-request-id']).toBe(
            'req-valid-correlation-01',
          );
          expect(okRes.body).toEqual({
            result: {
              data: {
                id: validUuid,
                requestIdFromAls: 'req-valid-correlation-01',
              },
            },
          });

          // 2. Hostile x-request-id header sanitized & replaced with UUID v4
          const sanitizedRes = await request(server)
            .get(queryUrl('not_found_base'))
            .set('x-request-id', 'malicious id with spaces & <script>')
            .expect(404);
          const generatedReqId = sanitizedRes.headers['x-request-id'];
          expect(generatedReqId).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
          );
          expect(
            (sanitizedRes.body as {error: {data: StandardTrpcErrorData}}).error
              .data,
          ).toMatchObject({
            code: 'NOT_FOUND',
            httpStatus: 404,
            appCode: 'RESOURCE_NOT_FOUND',
            requestId: generatedReqId,
            retryable: false,
          });

          // 3. ConflictError, ValidationError, ValidationPipe BadRequestException, Zod .input(), custom mapError
          const client = createClient<typeof errorRouter>('/trpc', {
            'x-request-id': 'req-client-42',
          });

          await expect(
            client.runScenario.query({scenario: 'conflict_base'}),
          ).rejects.toMatchObject({
            message: "User 'alice' already exists",
            data: {
              code: 'CONFLICT',
              httpStatus: 409,
              appCode: 'DUPLICATE_USER',
              requestId: 'req-client-42',
            },
          });

          await expect(
            client.runScenario.query({scenario: 'validation_base'}),
          ).rejects.toMatchObject({
            message: 'Domain validation failed',
            data: {
              code: 'BAD_REQUEST',
              appCode: 'VALIDATION_FAILED',
              errors: [{path: 'email', message: 'Domain blacklisted'}],
            },
          });

          await expect(
            client.runScenario.query({scenario: 'http_bad_request_pipe'}),
          ).rejects.toMatchObject({
            message: 'Input validation failed',
            data: {
              code: 'BAD_REQUEST',
              appCode: 'VALIDATION_FAILED',
              errors: [
                {message: 'fieldA is invalid'},
                {message: 'fieldB is required'},
              ],
            },
          });

          try {
            await client.runScenario.query({scenario: 'ok', label: 'x'});
            throw new Error('Expected BAD_REQUEST');
          } catch (err) {
            expect(err).toBeInstanceOf(TRPCClientError);
            const clientErr = err as TRPCClientError<typeof errorRouter>;
            const data = clientErr.data as unknown as StandardTrpcErrorData;
            expect(clientErr.message).toBe('Input validation failed');
            expect(data.appCode).toBe('VALIDATION_FAILED');
            expect(data.errors).toEqual([
              expect.objectContaining({path: 'label'}),
            ]);
            expect('code' in (data.errors?.[0] ?? {})).toBe(false);
          }

          await expect(
            client.runScenario.query({scenario: 'custom_mapped'}),
          ).rejects.toMatchObject({
            message: 'Ledger is temporarily locked',
            data: {
              code: 'PRECONDITION_FAILED',
              httpStatus: 412,
              appCode: 'LEDGER_LOCKED',
            },
          });

          // 4. RateLimitError (429) & ServiceUnavailableError (503) propagate Retry-After HTTP header
          const rateLimitRes = await request(server)
            .get(queryUrl('rate_limit_base'))
            .expect(429);
          expect(rateLimitRes.headers['retry-after']).toBe('30');

          const unavailableRes = await request(server)
            .get(queryUrl('unavailable_base'))
            .expect(503);
          expect(unavailableRes.headers['retry-after']).toBe('15');
          expect(
            (unavailableRes.body as {error: {message: string}}).error.message,
          ).toBe('Service temporarily unavailable');

          // 5. createContext HttpException (401) & unexpected Error (masked 500) include requestId
          const unauthCtxRes = await request(server)
            .get(queryUrl('ok'))
            .set('authorization', 'Bearer expired')
            .set('x-request-id', 'req-ctx-auth-fail')
            .expect(401);
          expect(unauthCtxRes.body).toMatchObject({
            error: {
              message: 'Access token has expired',
              data: {code: 'UNAUTHORIZED', requestId: 'req-ctx-auth-fail'},
            },
          });

          const crashCtxRes = await request(server)
            .get(queryUrl('ok'))
            .set('authorization', 'Bearer crash')
            .set('x-request-id', 'req-ctx-crash-500')
            .expect(500);
          expect(JSON.stringify(crashCtxRes.body)).not.toContain(
            'auth-db-secret-password-leaked',
          );
          expect(crashCtxRes.body).toMatchObject({
            error: {
              message: 'Internal server error',
              data: {
                code: 'INTERNAL_SERVER_ERROR',
                requestId: 'req-ctx-crash-500',
              },
            },
          });

          // 6. All 500 scenarios mask wire message/stack/errors while logging & surfacing unredacted cause to onError
          for (const secret500Scenario of [
            'internal_base',
            'http_internal_secret',
            'raw_zod_in_service',
            'corrupt_output',
            'unexpected_secret_error',
          ] as const) {
            loggedErrors.length = 0;

            try {
              await client.runScenario.query({scenario: secret500Scenario});
              throw new Error(`Expected 500 for ${secret500Scenario}`);
            } catch (err) {
              const clientErr = err as TRPCClientError<typeof errorRouter>;
              const data = clientErr.data as unknown as StandardTrpcErrorData;
              expect(clientErr.message).toBe('Internal server error');
              expect(data.code).toBe('INTERNAL_SERVER_ERROR');
              expect(data.httpStatus).toBe(500);
              expect(data.requestId).toBe('req-client-42');
              expect(data.stack).toBeUndefined();
              expect(data.errors).toBeUndefined();
            }

            expect(loggedErrors).toHaveLength(1);
            expect(loggedErrors[0]).toContain('[requestId=req-client-42]');
          }

          expect(recordedOnError).toContainEqual({
            path: 'runScenario',
            code: 'INTERNAL_SERVER_ERROR',
            serverMessage:
              'postgres://admin:UltraSecretDbPassword@prod-db:5432/core',
          });

          // 7. Malformed JSON with default exposeStackTrace: false omits stack trace
          const defaultNoStackParseRes = await request(server)
            .post('/trpc/runScenario')
            .set('Content-Type', 'application/json')
            .set('x-request-id', 'req-parse-no-stack')
            .send('{broken')
            .expect(400);
          expect(defaultNoStackParseRes.body).toEqual({
            error: {
              message: 'Invalid JSON payload',
              code: -32700,
              data: {
                code: 'PARSE_ERROR',
                httpStatus: 400,
                path: 'runScenario',
                appCode: 'PARSE_ERROR',
                requestId: 'req-parse-no-stack',
                retryable: false,
              },
            },
          });
        },
        app => {
          app.setGlobalPrefix('api');
          app.enableCors();
        },
      );
    });

    it('isolates Express malformed JSON (400 PARSE_ERROR) & 413 body-parser errors, enforces maxBatchSize, handles exposeStackTrace & throwing onError, and manages batch Retry-After headers', async () => {
      const transportT = initTRPC.create({allowOutsideOfServer: true});
      const transportRouter = transportT.router({
        ping: stubQuery(
          transportT.procedure.output(z.object({id: z.string()})),
        ),
        fail500: stubQuery(transportT.procedure.output(z.string())),
        rateLimit: stubQuery(
          transportT.procedure
            .input(z.object({seconds: z.number().int().positive()}))
            .output(z.string()),
        ),
        save: stubMutation(
          transportT.procedure
            .input(z.object({value: z.string()}))
            .output(z.object({saved: z.string()})),
        ),
      });

      const recordedCodes: TRPCError['code'][] = [];
      const loggedMessages: string[] = [];
      const logger: LoggerService = {
        log: () => undefined,
        warn: () => undefined,
        error: (msg: unknown) => {
          loggedMessages.push(String(msg));
        },
      };

      @Module({
        imports: [
          TrpcModule.forRoot({
            router: transportRouter,
            maxBatchSize: 2,
            allowMethodOverride: true,
            exposeStackTrace: true,
            logger,
            responseMeta: () => ({headers: {'X-Trpc-Custom': 'enabled'}}),
            onError: ({error}) => {
              recordedCodes.push(error.code);
              if (error.code === 'INTERNAL_SERVER_ERROR') {
                throw new Error('Telemetry sink offline');
              }
            },
            handlers: {
              ping: () => ({id: 'pong'}),
              fail500: () => {
                throw new Error('top-secret-signing-key-value');
              },
              rateLimit: ({input}) => {
                throw new RateLimitError('Rate limited', {
                  retryAfterSeconds: input.seconds,
                });
              },
              save: ({input}) => ({saved: input.value}),
            },
          }),
        ],
      })
      class TransportEdgeModule {}

      await withTrpcTestApp(
        TransportEdgeModule,
        async ({server, createClient}) => {
          // 1. Malformed JSON on POST /trpc/save -> PARSE_ERROR (-32700) + standalone X-Request-Id fallback
          const malformedRes = await request(server)
            .post('/trpc/save')
            .set('Content-Type', 'application/json')
            .set('x-request-id', 'req-malformed-json')
            .send('{"value": "unterminated')
            .expect(400);
          expect(malformedRes.headers['x-request-id']).toBe(
            'req-malformed-json',
          );
          expect(malformedRes.body).toEqual({
            error: {
              message: 'Invalid JSON payload',
              code: -32700,
              data: {
                code: 'PARSE_ERROR',
                httpStatus: 400,
                path: 'save',
                appCode: 'PARSE_ERROR',
                requestId: 'req-malformed-json',
                retryable: false,
                stack: expect.any(String) as string,
              },
            },
          });
          expect(recordedCodes).toContain('PARSE_ERROR');

          // 2. Oversized JSON body -> 413 PAYLOAD_TOO_LARGE (-32013)
          const largeRes = await request(server)
            .post('/trpc/save')
            .set('Content-Type', 'application/json')
            .set('x-request-id', 'req-413-limit')
            .send(JSON.stringify({value: 'x'.repeat(200)}))
            .expect(413);
          expect(largeRes.headers['x-request-id']).toBe('req-413-limit');
          expect(largeRes.body).toMatchObject({
            error: {
              code: -32013,
              data: {
                code: 'PAYLOAD_TOO_LARGE',
                httpStatus: 413,
                requestId: 'req-413-limit',
              },
            },
          });

          // 3. allowMethodOverride: true + custom responseMeta header
          const postQueryRes = await request(server)
            .post('/trpc/ping')
            .set('Content-Type', 'application/json')
            .send('{}')
            .expect(200);
          expect(postQueryRes.headers['x-trpc-custom']).toBe('enabled');
          expect(postQueryRes.headers['x-request-id']).toBeDefined();

          // 4. exposeStackTrace: true populates data.stack while keeping 500 message masked + survives throwing onError
          const fail500Res = await request(server)
            .get('/trpc/fail500')
            .expect(500);
          const fail500Err = (
            fail500Res.body as {
              error: {message: string; data: StandardTrpcErrorData};
            }
          ).error;
          expect(fail500Err.message).toBe('Internal server error');
          expect(typeof fail500Err.data.stack).toBe('string');
          expect(
            loggedMessages.some(m =>
              m.includes('onError callback threw an unexpected error'),
            ),
          ).toBe(true);

          // 5. Uniform 429 batch emits max Retry-After header; mixed [200, 429] 207 batch omits batch-wide Retry-After
          const uniformInput = encodeURIComponent(
            JSON.stringify({'0': {seconds: 10}, '1': {seconds: 60}}),
          );
          const uniform429Res = await request(server)
            .get(`/trpc/rateLimit,rateLimit?batch=1&input=${uniformInput}`)
            .expect(429);
          expect(uniform429Res.headers['retry-after']).toBe('60');
          expect(uniform429Res.headers['x-trpc-custom']).toBe('enabled');

          const mixedInput = encodeURIComponent(
            JSON.stringify({'1': {seconds: 25}}),
          );
          const mixed207Res = await request(server)
            .get(`/trpc/ping,rateLimit?batch=1&input=${mixedInput}`)
            .expect(207);
          expect(mixed207Res.headers['retry-after']).toBeUndefined();

          // 6. maxBatchSize: 2 allows 2-call batch and rejects 3-call batch with 400 BAD_REQUEST
          const client = createClient<typeof transportRouter>();
          await expect(
            Promise.all([client.ping.query(), client.ping.query()]),
          ).resolves.toEqual([{id: 'pong'}, {id: 'pong'}]);
          await expect(
            Promise.all([
              client.ping.query(),
              client.ping.query(),
              client.ping.query(),
            ]),
          ).rejects.toMatchObject({
            message: 'Batch call exceeds maximum size',
            data: {code: 'BAD_REQUEST', httpStatus: 400},
          });
        },
        app => {
          app.useBodyParser('json', {limit: '64b'});
        },
      );
    });
  });
});
