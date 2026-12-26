import {
  Controller,
  Get,
  Injectable,
  Logger as NestLogger,
  Module,
  Post,
  Version,
  VersioningType,
  type BeforeApplicationShutdown,
  type OnApplicationShutdown,
  type OnModuleDestroy,
} from '@nestjs/common';
import {Test} from '@nestjs/testing';
import type {
  LogRecord,
  Logger as OtelLogger,
} from '@stardustsorcery/lib-common';
import {
  InjectLogger,
  RequestContextService,
} from '@stardustsorcery/nestjs-lib-common';
import type {Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {afterEach, describe, expect, it} from 'vitest';
import {AppCoreModule, AppLifecycleService} from '../app-core/index.js';
import {HealthStateService} from '../health/index.js';
import {createNestTestApp} from '../testing/index.js';
import {createNestApp, startNestApp} from './index.js';

describe('Unified bootstrap runners (startNestApp, createNestApp, configureNestApp) & ./testing createNestTestApp', () => {
  afterEach(() => {
    NestLogger.overrideLogger(false);
    NestLogger.detachBuffer();
  });

  it('runs HTTP bootstrap with declarative globalPrefix, versioning, beforeInit ordering, OTel logger attachment, and createNestTestApp', async () => {
    const hookEvents: string[] = [];
    const logRecords: LogRecord[] = [];
    const GREETING_TOKEN = Symbol('GREETING_TOKEN');

    @Controller('status')
    class StatusController {
      constructor(private readonly requestContext: RequestContextService) {}

      @Get()
      @Version('1')
      getStatus() {
        return {
          ok: true,
          requestId: this.requestContext.getRequestId(),
        };
      }
    }

    @Injectable()
    class ConfigurableGreetingService {
      constructor(private readonly greeting = 'default-hello') {}

      read(): string {
        return this.greeting;
      }
    }

    @Controller('greet')
    class GreetController {
      constructor(private readonly service: ConfigurableGreetingService) {}

      @Get()
      @Version('1')
      greet() {
        return {greeting: this.service.read()};
      }
    }

    @Module({
      imports: [
        AppCoreModule.forRoot({
          serviceName: 'bootstrap-http-api',
          globalPrefix: 'api',
          versioning: {
            type: VersioningType.URI,
            defaultVersion: '1',
          },
          beforeInit: () => {
            hookEvents.push('appCore.beforeInit');
          },
          logging: {
            sink: record => {
              logRecords.push(record);
            },
          },
        }),
      ],
      controllers: [StatusController, GreetController],
      providers: [
        {
          provide: GREETING_TOKEN,
          useValue: 'prod-hello',
        },
        {
          provide: ConfigurableGreetingService,
          inject: [GREETING_TOKEN],
          useFactory: (msg: string) => new ConfigurableGreetingService(msg),
        },
      ],
    })
    class HttpServiceModule {}

    // 1. startNestApp in HTTP mode on ephemeral port 0
    const startedApp = await startNestApp(HttpServiceModule, {
      port: 0,
      host: '127.0.0.1',
      shutdownHooks: false,
      beforeInit: () => {
        hookEvents.push('options.beforeInit');
      },
    });

    try {
      expect(hookEvents).toEqual(['appCore.beforeInit', 'options.beforeInit']);
      const server = startedApp.getHttpServer() as Server;
      const {port} = server.address() as AddressInfo;
      const origin = `http://127.0.0.1:${String(port)}`;

      const statusRes = await globalThis.fetch(`${origin}/api/v1/status`, {
        headers: {'x-request-id': 'req-start-http-1'},
      });
      expect(statusRes.status).toBe(200);
      expect(statusRes.headers.get('x-request-id')).toBe('req-start-http-1');
      await expect(statusRes.json()).resolves.toEqual({
        ok: true,
        requestId: 'req-start-http-1',
      });

      const livezRes = await globalThis.fetch(`${origin}/livez`);
      expect(livezRes.status).toBe(200);

      // Buffered NestFactory startup logs were flushed through OTel sink with service.name
      expect(
        logRecords.some(
          r => r.resource?.['service.name'] === 'bootstrap-http-api',
        ),
      ).toBe(true);
    } finally {
      startedApp.useLogger(false);
      await startedApp.close();
    }

    // 2. createNestTestApp (./testing) supports both AppModule + customizeBuilder and TestingModuleBuilder directly
    hookEvents.length = 0;
    const testApp = await createNestTestApp(HttpServiceModule, {
      customizeBuilder: builder =>
        builder.overrideProvider(GREETING_TOKEN).useValue('overridden-hello'),
    });
    try {
      expect(hookEvents).toEqual(['appCore.beforeInit']);
      const res = await testApp.fetch('/api/v1/greet');
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toEqual({
        greeting: 'overridden-hello',
      });
    } finally {
      await testApp.close();
    }

    const directBuilder = Test.createTestingModule({
      imports: [HttpServiceModule],
    })
      .overrideProvider(GREETING_TOKEN)
      .useValue('direct-builder-hello');
    const directTestApp = await createNestTestApp(directBuilder);
    try {
      const res = await directTestApp.fetch('/api/v1/greet');
      await expect(res.json()).resolves.toEqual({
        greeting: 'direct-builder-hello',
      });
    } finally {
      await directTestApp.close();
    }
  });

  it('supports headless worker / portless batch job mode ({ http: false }) and programmatic AppLifecycleService.requestShutdown() across both headless and HTTP apps', async () => {
    const lifecycleTrace: string[] = [];
    const jobLogs: LogRecord[] = [];

    @Injectable()
    class KafkaLikeWorkerAdapter
      implements
        OnModuleDestroy,
        BeforeApplicationShutdown,
        OnApplicationShutdown
    {
      constructor(
        private readonly requestContext: RequestContextService,
        private readonly lifecycle: AppLifecycleService,
        @InjectLogger() private readonly logger: OtelLogger,
      ) {}

      async processBatchAndExit(): Promise<void> {
        await this.requestContext.run(
          {requestId: 'batch-run-2026'},
          async () => {
            await Promise.resolve();
            this.logger.info('Batch item processed');
          },
        );
        await this.lifecycle.requestShutdown('batch-completed');
      }

      onModuleDestroy(): void {
        lifecycleTrace.push('onModuleDestroy');
      }

      beforeApplicationShutdown(signal?: string): void {
        lifecycleTrace.push(`beforeApplicationShutdown:${signal ?? 'none'}`);
      }

      onApplicationShutdown(signal?: string): void {
        lifecycleTrace.push(`onApplicationShutdown:${signal ?? 'none'}`);
      }
    }

    @Module({
      imports: [
        AppCoreModule.forRoot({
          serviceName: 'nightly-batch-job',
          globalPrefix: 'ignored-in-headless',
          logging: {
            sink: record => {
              jobLogs.push(record);
            },
          },
        }),
      ],
      providers: [KafkaLikeWorkerAdapter],
    })
    class HeadlessBatchJobModule {}

    // 1. Headless portless startup via startNestApp(..., { http: false })
    const headlessCtx = await startNestApp(HeadlessBatchJobModule, {
      http: false,
      shutdownHooks: false,
    });
    expect('getHttpServer' in headlessCtx).toBe(false);

    const worker = headlessCtx.get(KafkaLikeWorkerAdapter);
    const lifecycle = headlessCtx.get(AppLifecycleService);
    const healthState = headlessCtx.get(HealthStateService);

    expect(lifecycle.isShuttingDown()).toBe(false);
    await worker.processBatchAndExit();

    expect(lifecycle.isShuttingDown()).toBe(true);
    expect(healthState.isShuttingDown()).toBe(true);
    expect(lifecycleTrace).toEqual([
      'onModuleDestroy',
      'beforeApplicationShutdown:batch-completed',
      'onApplicationShutdown:batch-completed',
    ]);
    expect(jobLogs).toContainEqual(
      expect.objectContaining({
        level: 'info',
        message: 'Batch item processed',
        attributes: {requestId: 'batch-run-2026'},
        resource: {'service.name': 'nightly-batch-job'},
      }),
    );

    // Idempotent second call returns resolved shutdown promise without re-running hooks
    await expect(
      lifecycle.requestShutdown('duplicate-call'),
    ).resolves.toBeUndefined();
    expect(lifecycleTrace).toHaveLength(3);

    // 2. HTTP control endpoint triggering AppLifecycleService.requestShutdown() gracefully
    const httpShutdownTrace: string[] = [];

    @Controller('admin')
    class AdminControlController implements OnApplicationShutdown {
      constructor(private readonly appLifecycle: AppLifecycleService) {}

      @Post('exit')
      triggerExit() {
        // Schedule shutdown after response flushes or observe immediate draining flag
        setImmediate(() => {
          void this.appLifecycle.requestShutdown('admin-control-exit');
        });
        return {draining: true};
      }

      onApplicationShutdown(signal?: string): void {
        httpShutdownTrace.push(`httpClosed:${signal ?? 'none'}`);
      }
    }

    @Module({
      imports: [
        AppCoreModule.forRoot({
          logging: false,
          health: {logger: false},
        }),
      ],
      controllers: [AdminControlController],
    })
    class HybridControlAppModule {}

    const controlTestApp = await createNestTestApp(HybridControlAppModule);
    const controlLifecycle = controlTestApp.app.get(AppLifecycleService);

    const exitRes = await controlTestApp.fetch('/admin/exit', {method: 'POST'});
    expect(exitRes.status).toBe(201);
    await expect(exitRes.json()).resolves.toEqual({draining: true});

    // Wait briefly for setImmediate -> requestShutdown promise to settle
    await new Promise(resolve => {
      setTimeout(resolve, 30);
    });
    await controlLifecycle.requestShutdown('admin-control-exit');
    expect(controlLifecycle.isShuttingDown()).toBe(true);
    expect(httpShutdownTrace).toEqual(['httpClosed:admin-control-exit']);

    // 3. Unbound AppLifecycleService rejects with clear diagnostic message
    const unboundModule = await Test.createTestingModule({
      imports: [AppCoreModule.forRoot({logging: false})],
    }).compile();
    const unboundLifecycle = unboundModule.get(AppLifecycleService);
    await expect(unboundLifecycle.requestShutdown()).rejects.toThrow(
      /not bound to a NestJS application instance/,
    );
    await unboundModule.close();

    // 4. Invalid port validation
    await expect(
      startNestApp(HeadlessBatchJobModule, {port: -1}),
    ).rejects.toThrow(RangeError);
    const bareHttpApp = await createNestApp(HybridControlAppModule, {
      logger: false,
      shutdownHooks: false,
    });
    await bareHttpApp.close();
  });
});
