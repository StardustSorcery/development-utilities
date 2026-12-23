import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Injectable,
  Module,
  Post,
  type ArgumentsHost,
  type OnModuleInit,
} from '@nestjs/common';
import {HttpAdapterHost} from '@nestjs/core';
import {
  HealthCheckService,
  HealthIndicatorService,
  TerminusModule,
} from '@nestjs/terminus';
import {Test} from '@nestjs/testing';
import {
  ConflictError,
  InternalError,
  RateLimitError,
  ResourceNotFoundError,
  UnauthorizedError,
  type LogRecord,
} from '@stardustsorcery/lib-common';
import {LoggingModule} from '@stardustsorcery/nestjs-lib-common';
import request from 'supertest';
import {describe, expect, it} from 'vitest';
import {z} from 'zod';
import {ZodBody} from '../decorators/zod-body.decorator.js';
import {ZodResponse} from '../decorators/zod-response.decorator.js';
import {claimExpressMountPaths} from '../internal/express-mount.js';
import {
  RestModule,
  type RestOptions,
  type RestOptionsFactory,
} from '../module/index.js';
import {ProblemDetailsExceptionFilter} from './problem-details.filter.js';
import {
  PROBLEM_JSON_CONTENT_TYPE,
  type ProblemDetailsErrorContext,
} from './problem-details.types.js';

@Controller('api/orders')
class OrdersTestController {
  @Get('missing')
  getMissing() {
    throw new ResourceNotFoundError('Order', 'ord-99');
  }

  @Get('conflict')
  getConflict() {
    throw new ConflictError('Order already settled', {
      code: 'ORDER_ALREADY_SETTLED',
    });
  }

  @Get('rate-limit')
  getRateLimited() {
    throw new RateLimitError('Slow down', {retryAfterSeconds: 15});
  }

  @Get('unauthorized')
  @Header('WWW-Authenticate', 'Bearer realm="orders"')
  getUnauthorized() {
    throw new UnauthorizedError('Missing bearer credentials', {
      code: 'AUTH_REQUIRED',
    });
  }

  @Get('secret-crash')
  getSecretCrash() {
    throw new InternalError('redis://:s3cr3t@10.0.0.5:6379 ECONNRESET');
  }

  @Get('broken-output')
  @ZodResponse({schema: z.object({id: z.uuid()})})
  getBrokenOutput(): {id: string} {
    return {id: 'not-a-uuid'};
  }

  @Post()
  create(
    @ZodBody(z.object({amount: z.number().positive()}))
    body: {
      amount: number;
    },
  ) {
    return {amount: body.amount};
  }
}

@Controller('rpc-webhooks')
class RpcPrefixLookalikeRestController {
  @Get('fail')
  fail() {
    throw new ResourceNotFoundError('Webhook', 'wh-1');
  }
}

@Controller('rpc')
class SimulatedCustomRpcMountController {
  @Get('fail')
  fail() {
    throw new BadRequestException('Simulated /rpc route exception');
  }
}

@Controller('custom-excluded')
class ExplicitlyExcludedController {
  @Get('fail')
  fail() {
    throw new BadRequestException('Explicitly excluded route');
  }
}

@Controller('api/probe')
class TerminusController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly indicator: HealthIndicatorService,
  ) {}

  @Get()
  check() {
    return this.health.check([
      () => this.indicator.check('db').down({reason: 'replica-lag'}),
    ]);
  }
}

@Module({})
class SimulatedCustomRpcExpressMountModule implements OnModuleInit {
  constructor(private readonly httpAdapterHost: HttpAdapterHost) {}

  onModuleInit(): void {
    const expressApp = this.httpAdapterHost.httpAdapter.getInstance<object>();
    claimExpressMountPaths(expressApp, ['/rpc', '/healthz'], 'CustomStack');
  }
}

describe('ProblemDetailsExceptionFilter & RestModule', () => {
  it('formats REST errors as RFC 9457 application/problem+json, dynamically excludes claimed Express mount paths + excludePaths + 503 health checks, and logs structured 5xx OTel records', async () => {
    const recordedErrors: ProblemDetailsErrorContext[] = [];
    const otelRecords: LogRecord[] = [];

    const moduleRef = await Test.createTestingModule({
      imports: [
        LoggingModule.forRoot({
          serviceName: 'orders-rest-api',
          sink: record => {
            otelRecords.push(record);
          },
        }),
        TerminusModule,
        SimulatedCustomRpcExpressMountModule,
        RestModule.forRoot({
          typeBaseUri: 'https://api.example.com/problems',
          excludePaths: ['/custom-excluded'],
          onError: ctx => {
            recordedErrors.push(ctx);
          },
        }),
      ],
      controllers: [
        OrdersTestController,
        RpcPrefixLookalikeRestController,
        SimulatedCustomRpcMountController,
        ExplicitlyExcludedController,
        TerminusController,
      ],
    }).compile();

    const app = moduleRef.createNestApplication();
    app.useLogger(false);
    await app.init();
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    try {
      // 1. 404 ResourceNotFoundError + query-string stripping on instance + standalone X-Request-Id correlation fallback
      const missingRes = await request(httpServer)
        .get('/api/orders/missing?access_token=top-secret')
        .set('X-Request-Id', 'req-orders-404')
        .expect(404);
      expect(missingRes.headers['content-type']).toContain(
        PROBLEM_JSON_CONTENT_TYPE,
      );
      expect(missingRes.headers['x-request-id']).toBe('req-orders-404');
      expect(missingRes.body).toEqual({
        type: 'https://api.example.com/problems/resource-not-found',
        title: 'Not Found',
        status: 404,
        detail: "Order 'ord-99' was not found",
        instance: '/api/orders/missing',
        code: 'RESOURCE_NOT_FOUND',
        requestId: 'req-orders-404',
      });

      // 2. HEAD request returns Problem Details headers and status with empty body
      const headRes = await request(httpServer)
        .head('/api/orders/missing')
        .set('X-Request-Id', 'req-head-404')
        .expect(404);
      expect(headRes.headers['content-type']).toContain(
        PROBLEM_JSON_CONTENT_TYPE,
      );
      expect(headRes.headers['x-request-id']).toBe('req-head-404');
      expect((headRes as {readonly text?: string}).text ?? '').toBe('');

      // 3. 429 RateLimitError sets Retry-After header; @Header('WWW-Authenticate', ...) is preserved on 401
      const rateRes = await request(httpServer)
        .get('/api/orders/rate-limit')
        .expect(429);
      expect(rateRes.headers['retry-after']).toBe('15');
      expect(rateRes.body).toMatchObject({
        status: 429,
        code: 'RATE_LIMITED',
      });

      const unauthRes = await request(httpServer)
        .get('/api/orders/unauthorized')
        .expect(401);
      expect(unauthRes.headers['www-authenticate']).toBe(
        'Bearer realm="orders"',
      );
      expect(unauthRes.body).toMatchObject({
        status: 401,
        code: 'AUTH_REQUIRED',
      });

      // 4. 400 ZodBody validation failure + malformed JSON body-parser error
      const invalidBodyRes = await request(httpServer)
        .post('/api/orders')
        .send({amount: -5})
        .expect(400);
      expect(invalidBodyRes.headers['content-type']).toContain(
        PROBLEM_JSON_CONTENT_TYPE,
      );
      expect(invalidBodyRes.body).toMatchObject({
        type: 'https://api.example.com/problems/validation-failed',
        title: 'Bad Request',
        status: 400,
        detail: 'Request payload validation failed',
        code: 'VALIDATION_FAILED',
        errors: [expect.objectContaining({path: 'amount'})],
      });

      const malformedJsonRes = await request(httpServer)
        .post('/api/orders')
        .set('Content-Type', 'application/json')
        .send('{"amount": ')
        .expect(400);
      expect(malformedJsonRes.headers['content-type']).toContain(
        PROBLEM_JSON_CONTENT_TYPE,
      );
      expect(malformedJsonRes.body).toMatchObject({
        status: 400,
        title: 'Bad Request',
        code: 'BAD_REQUEST',
      });

      // 5. 500 InternalError & 500 ZodResponseInterceptor failure mask internal secrets while emitting structured OTel LogRecord
      otelRecords.length = 0;
      const crashRes = await request(httpServer)
        .get('/api/orders/secret-crash')
        .set('X-Request-Id', 'bad header with spaces <script>alert(1)</script>')
        .expect(500);
      const generatedId = crashRes.headers['x-request-id'] ?? '';
      expect(generatedId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );
      expect(JSON.stringify(crashRes.body)).not.toContain('s3cr3t');
      expect(crashRes.body).toEqual({
        type: 'https://api.example.com/problems/internal-error',
        title: 'Internal Server Error',
        status: 500,
        instance: '/api/orders/secret-crash',
        code: 'INTERNAL_ERROR',
        requestId: generatedId,
      });

      expect(otelRecords).toHaveLength(1);
      expect(otelRecords[0]).toMatchObject({
        level: 'error',
        attributes: {
          context: 'ProblemDetailsExceptionFilter',
          httpStatus: 500,
          httpMethod: 'GET',
          httpPath: '/api/orders/secret-crash',
          errorCode: 'INTERNAL_ERROR',
          requestId: generatedId,
        },
        resource: {'service.name': 'orders-rest-api'},
      });
      expect(otelRecords[0]?.error?.type).toBe('InternalError');
      expect(otelRecords[0]?.error?.message).toContain('s3cr3t');

      const brokenOutputRes = await request(httpServer)
        .get('/api/orders/broken-output')
        .expect(500);
      expect(brokenOutputRes.body).toMatchObject({
        status: 500,
        title: 'Internal Server Error',
        code: 'INTERNAL_ERROR',
      });
      expect('detail' in (brokenOutputRes.body as object)).toBe(false);
      expect('errors' in (brokenOutputRes.body as object)).toBe(false);

      expect(
        recordedErrors.some(
          entry =>
            entry.status === 500 &&
            entry.exception instanceof InternalError &&
            entry.exception.message.includes('s3cr3t'),
        ),
      ).toBe(true);

      // 6. Dynamic Express mount exclusion: custom `/rpc/*` (from Symbol.for('@stardustsorcery/nestjs-express-mounts'))
      //    and `/custom-excluded/*` delegate to BaseExceptionFilter, whereas `/rpc-webhooks/*` is formatted as RFC 9457!
      const excludedRpcRes = await request(httpServer)
        .get('/rpc/fail')
        .expect(400);
      expect(excludedRpcRes.headers['content-type']).toContain(
        'application/json',
      );
      expect(excludedRpcRes.body).toEqual({
        statusCode: 400,
        message: 'Simulated /rpc route exception',
        error: 'Bad Request',
      });

      const explicitlyExcludedRes = await request(httpServer)
        .get('/custom-excluded/fail')
        .expect(400);
      expect(explicitlyExcludedRes.headers['content-type']).toContain(
        'application/json',
      );
      expect(explicitlyExcludedRes.body).toEqual({
        statusCode: 400,
        message: 'Explicitly excluded route',
        error: 'Bad Request',
      });

      const lookalikeRestRes = await request(httpServer)
        .get('/rpc-webhooks/fail')
        .expect(404);
      expect(lookalikeRestRes.headers['content-type']).toContain(
        PROBLEM_JSON_CONTENT_TYPE,
      );
      expect(lookalikeRestRes.body).toMatchObject({
        status: 404,
        code: 'RESOURCE_NOT_FOUND',
      });

      // 7. Structural 503 health-check payload inside a controller is passed through untouched as application/json
      const terminusRes = await request(httpServer)
        .get('/api/probe')
        .expect(503);
      expect(terminusRes.headers['content-type']).toContain('application/json');
      expect(terminusRes.body).toEqual({
        status: 'error',
        info: {},
        error: {db: {status: 'down', reason: 'replica-lag'}},
        details: {db: {status: 'down', reason: 'replica-lag'}},
      });
    } finally {
      await app.close();
    }
  });

  it('ignores non-HTTP execution contexts (Kafka/RPC, WS, GraphQL) untouched without throwing or logging, and guards headersSent responses', () => {
    const logged: string[] = [];
    let onErrorCalled = false;
    const filter = new ProblemDetailsExceptionFilter({
      logger: {
        log: () => undefined,
        error: (msg: unknown) => {
          logged.push(String(msg));
        },
        warn: () => undefined,
      },
      onError: () => {
        onErrorCalled = true;
        throw new Error('Telemetry sink offline');
      },
    });

    for (const nonHttpType of ['rpc', 'ws', 'graphql'] as const) {
      const transportError = new Error(`${nonHttpType} transport failure`);
      const nonHttpHost = {
        getType: () => nonHttpType,
        switchToHttp: () => {
          throw new Error('Must never call switchToHttp on non-HTTP contexts');
        },
      } as unknown as ArgumentsHost;

      expect(() => {
        filter.catch(transportError, nonHttpHost);
      }).not.toThrow();
    }
    expect(onErrorCalled).toBe(false);
    expect(logged).toHaveLength(0);

    const committedHost = {
      getType: () => 'http',
      switchToHttp: () => ({
        getRequest: () => ({
          method: 'GET',
          url: '/api/stream',
          headers: {'x-request-id': 'req-stream-1'},
        }),
        getResponse: () => ({
          headersSent: true,
          setHeader: () => {
            throw new Error('Must not write headers when headersSent is true');
          },
        }),
      }),
    } as unknown as ArgumentsHost;

    expect(() => {
      filter.catch(new Error('Mid-stream failure'), committedHost);
    }).not.toThrow();
    expect(onErrorCalled).toBe(true);
    expect(logged.some(entry => entry.includes('req-stream-1'))).toBe(true);
    expect(logged.some(entry => entry.includes('onError callback'))).toBe(true);
  });

  it('supports ConfigurableModuleBuilder forRootAsync (useFactory, useClass, useExisting) and validates options eagerly', async () => {
    expect(() => RestModule.forRoot({typeBaseUri: '   '})).toThrow(RangeError);
    expect(() =>
      RestModule.forRoot({excludePaths: ['/invalid?query=1']}),
    ).toThrow(RangeError);
    expect(() => RestModule.forRootAsync({})).toThrow(
      /exactly one of "useFactory", "useClass", or "useExisting"/,
    );

    @Injectable()
    class RestConfigFactory implements RestOptionsFactory {
      createRestOptions(): RestOptions {
        return {typeBaseUri: 'https://errors.example.test', logger: false};
      }
    }

    @Module({
      providers: [RestConfigFactory],
      exports: [RestConfigFactory],
    })
    class ConfigHostModule {}

    const classModule = await Test.createTestingModule({
      imports: [RestModule.forRootAsync({useClass: RestConfigFactory})],
      controllers: [OrdersTestController],
    }).compile();
    const classApp = classModule.createNestApplication();
    await classApp.init();
    try {
      const res = await request(
        classApp.getHttpServer() as Parameters<typeof request>[0],
      )
        .get('/api/orders/conflict')
        .expect(409);
      expect(res.body).toMatchObject({
        type: 'https://errors.example.test/order-already-settled',
        title: 'Conflict',
        status: 409,
        code: 'ORDER_ALREADY_SETTLED',
      });
    } finally {
      await classApp.close();
    }

    const existingModule = await Test.createTestingModule({
      imports: [
        RestModule.forRootAsync({
          imports: [ConfigHostModule],
          useExisting: RestConfigFactory,
        }),
      ],
    }).compile();
    expect(existingModule.get(ProblemDetailsExceptionFilter)).toBeInstanceOf(
      ProblemDetailsExceptionFilter,
    );
    await existingModule.close();
  });
});
