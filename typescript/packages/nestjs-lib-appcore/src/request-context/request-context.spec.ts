import {
  ArgumentsHost,
  Body,
  Catch,
  Controller,
  ExceptionFilter,
  Get,
  HttpException,
  HttpStatus,
  Injectable,
  InternalServerErrorException,
  Module,
  type OnModuleInit,
  Post,
  UseFilters,
} from '@nestjs/common';
import {HttpAdapterHost} from '@nestjs/core';
import {Test} from '@nestjs/testing';
import {REQUEST_ID_HEADER} from '@stardustsorcery/lib-common';
import {
  RequestContextService,
  getRequestContext,
  getRequestId,
} from '@stardustsorcery/nestjs-lib-common';
import type {Application, Request, Response} from 'express';
import request from 'supertest';
import {describe, expect, it} from 'vitest';
import {
  RESPONSE_REQUEST_ID_HEADER,
  RequestContextModule,
  ensureHttpRequestContext,
  runInHttpRequestContext,
  type HttpRequestLike,
  type RequestContextOptions,
  type RequestContextOptionsFactory,
} from './index.js';

const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@Catch()
class RequestIdEchoFilter implements ExceptionFilter {
  constructor(private readonly requestContext: RequestContextService) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;
    res.status(status).json({
      status,
      requestId: this.requestContext.getRequestId() ?? null,
    });
  }
}

@Controller('items')
@UseFilters(RequestIdEchoFilter)
class SampleItemsController {
  constructor(private readonly requestContext: RequestContextService) {}

  @Get()
  async list() {
    await new Promise(resolve => {
      setTimeout(resolve, 5);
    });
    return {
      requestId: this.requestContext.getRequestId(),
      fnRequestId: getRequestId(),
      trace: getRequestContext()?.trace ?? null,
    };
  }

  @Post()
  create(@Body() payload: {readonly title?: string}) {
    return {
      title: payload.title,
      requestId: this.requestContext.getRequestId(),
    };
  }

  @Get('fail')
  fail(): never {
    throw new InternalServerErrorException('boom');
  }
}

describe('RequestContextModule (HTTP ingress -> nestjs-lib-common AsyncLocalStorage)', () => {
  it('propagates requestId and W3C traceparent across prefixed REST GET/POST (body-parser streams), raw Express routes, 404s, and filters while rejecting malformed headers', async () => {
    @Module({})
    class RawRpcMountModule implements OnModuleInit {
      constructor(private readonly httpAdapterHost: HttpAdapterHost) {}

      onModuleInit(): void {
        const expressApp =
          this.httpAdapterHost.httpAdapter.getInstance<Application>();
        expressApp.post('/raw-rpc', (req: Request, res: Response) => {
          res.status(200).json({
            alsRequestId: getRequestId(),
            headerRequestId: req.headers[REQUEST_ID_HEADER],
            body: req.body as unknown,
          });
        });
      }
    }

    const moduleRef = await Test.createTestingModule({
      imports: [RequestContextModule.forRoot(), RawRpcMountModule],
      controllers: [SampleItemsController],
      providers: [RequestIdEchoFilter],
    }).compile();

    const app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');

    const priorHookSeenIds: (string | undefined)[] = [];
    const adapter = app.get(HttpAdapterHost).httpAdapter as unknown as {
      setOnRequestHook: (
        fn: (req: Request, res: Response, done: () => void) => void,
      ) => void;
    };
    adapter.setOnRequestHook((_req, _res, done) => {
      priorHookSeenIds.push(getRequestId());
      done();
    });

    await app.init();
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    try {
      const validGet = await request(httpServer)
        .get('/api/items')
        .set('x-request-id', '  req-client-42:trace_1.0  ')
        .set(
          'traceparent',
          '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
        )
        .expect(200);
      expect(validGet.headers['x-request-id']).toBe('req-client-42:trace_1.0');
      expect(validGet.body).toEqual({
        requestId: 'req-client-42:trace_1.0',
        fnRequestId: 'req-client-42:trace_1.0',
        trace: {
          traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
          spanId: '00f067aa0ba902b7',
          traceFlags: 1,
        },
      });

      const postRes = await request(httpServer)
        .post('/api/items')
        .set('x-request-id', 'req-post-body-99')
        .send({title: 'Streamed JSON payload'})
        .expect(201);
      expect(postRes.headers['x-request-id']).toBe('req-post-body-99');
      expect(postRes.body).toEqual({
        title: 'Streamed JSON payload',
        requestId: 'req-post-body-99',
      });

      const rawRpcRes = await request(httpServer)
        .post('/raw-rpc')
        .send({hello: 'world'})
        .expect(200);
      const generatedRpcId = rawRpcRes.headers['x-request-id'] ?? '';
      expect(generatedRpcId).toMatch(UUID_V4_REGEX);
      expect(rawRpcRes.body).toEqual({
        alsRequestId: generatedRpcId,
        headerRequestId: generatedRpcId,
        body: {hello: 'world'},
      });

      for (const malicious of [
        '   ',
        'bad id with spaces',
        '<script>alert(1)</script>',
        '{"injected":"json"}',
        'a'.repeat(129),
      ]) {
        const sanitizedRes = await request(httpServer)
          .get('/api/items')
          .set('x-request-id', malicious)
          .expect(200);
        const echoed = sanitizedRes.headers['x-request-id'] ?? '';
        expect(echoed).toMatch(UUID_V4_REGEX);
        expect((sanitizedRes.body as {requestId: string}).requestId).toBe(
          echoed,
        );
      }

      const errRes = await request(httpServer)
        .get('/api/items/fail')
        .set('x-request-id', 'req-filter-500')
        .expect(500);
      expect(errRes.headers['x-request-id']).toBe('req-filter-500');
      expect(errRes.body).toEqual({status: 500, requestId: 'req-filter-500'});

      const notFoundRes = await request(httpServer)
        .get('/unmatched-outside-prefix')
        .expect(404);
      expect(notFoundRes.headers['x-request-id']).toMatch(UUID_V4_REGEX);

      expect(priorHookSeenIds.length).toBeGreaterThan(0);
      expect(priorHookSeenIds.every(id => typeof id === 'string')).toBe(true);
      expect(RESPONSE_REQUEST_ID_HEADER).toBe('X-Request-Id');
    } finally {
      await app.close();
    }
  });

  it('supports forRootAsync (useExisting), trustIncomingHeader=false, standalone runInHttpRequestContext, and headless ApplicationContext no-op', async () => {
    @Injectable()
    class CustomOptionsFactory implements RequestContextOptionsFactory {
      createRequestContextOptions(): RequestContextOptions {
        let counter = 0;
        return {
          trustIncomingHeader: false,
          generateRequestId: () => {
            counter += 1;
            return `server-gen-${String(counter)}`;
          },
        };
      }
    }

    @Module({
      providers: [CustomOptionsFactory],
      exports: [CustomOptionsFactory],
    })
    class FactoryHostModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [
        RequestContextModule.forRootAsync({
          imports: [FactoryHostModule],
          useExisting: CustomOptionsFactory,
        }),
      ],
      controllers: [SampleItemsController],
      providers: [RequestIdEchoFilter],
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    try {
      const res = await request(httpServer)
        .get('/items')
        .set('x-request-id', 'untrusted-client-id')
        .expect(200);
      expect(res.headers['x-request-id']).toBe('server-gen-1');
      expect((res.body as {requestId: string}).requestId).toBe('server-gen-1');
    } finally {
      await app.close();
    }

    const fakeReq: HttpRequestLike = {
      headers: {'x-request-id': 'standalone-1'},
    };
    const setHeaders: Record<string, string> = {};
    const fakeRes = {
      headersSent: false,
      setHeader: (name: string, value: string) => {
        setHeaders[name] = value;
      },
    };
    const seenInside = runInHttpRequestContext(fakeReq, fakeRes, () =>
      getRequestId(),
    );
    expect(seenInside).toBe('standalone-1');
    expect(ensureHttpRequestContext(fakeReq, fakeRes).requestId).toBe(
      'standalone-1',
    );
    expect(setHeaders['X-Request-Id']).toBe('standalone-1');

    for (const controlPayload of ['bad\r\nheader: 1', 'ansi-\u001b[31mred']) {
      expect(
        ensureHttpRequestContext({headers: {'x-request-id': controlPayload}})
          .requestId,
      ).toMatch(UUID_V4_REGEX);
    }

    expect(() => RequestContextModule.forRoot({maxRequestIdLength: 0})).toThrow(
      RangeError,
    );
    expect(() => RequestContextModule.forRootAsync({})).toThrow(
      'RequestContextModule.forRootAsync requires exactly one of "useFactory", "useClass", or "useExisting".',
    );

    const standalone = await Test.createTestingModule({
      imports: [RequestContextModule.forRoot()],
    }).compile();
    await expect(standalone.init()).resolves.toBeDefined();
    await standalone.close();
  });
});
