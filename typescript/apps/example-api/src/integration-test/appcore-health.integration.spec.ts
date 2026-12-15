import {Module} from '@nestjs/common';
import {Test} from '@nestjs/testing';
import {
  AppCoreModule,
  HealthModule,
  HealthStateService,
} from '@stardustsorcery/nestjs-lib-appcore';
import type {Server} from 'node:http';
import request from 'supertest';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {
  UUID_V4_PATTERN,
  createExampleApiTestContext,
  type ExampleApiTestContext,
  type SupertestTarget,
} from './test-harness.js';

describe('AppCore Health & RequestContext integration (@stardustsorcery/nestjs-lib-appcore)', () => {
  let ctx: ExampleApiTestContext;

  beforeEach(async () => {
    ctx = await createExampleApiTestContext();
  });

  afterEach(async () => {
    await ctx.close();
  });

  it('exposes /livez, /readyz, and /startupz at root ignoring setGlobalPrefix("api"), echoes X-Request-Id, and excludes them from OpenAPI /docs-json', async () => {
    for (const [probePath, expectedDetails] of [
      ['/livez', {liveness: {status: 'up'}}],
      ['/readyz', {readiness: {status: 'up'}, taskStorage: {status: 'up'}}],
      ['/startupz', {startup: {status: 'up'}}],
    ] as const) {
      const res = await request(ctx.httpServer).get(probePath).expect(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['x-request-id']).toMatch(UUID_V4_PATTERN);
      expect(res.body).toEqual({
        status: 'ok',
        info: expectedDetails,
        error: {},
        details: expectedDetails,
      });
    }

    for (const prefixedPath of ['/api/livez', '/api/readyz', '/api/startupz']) {
      await request(ctx.httpServer).get(prefixedPath).expect(404);
    }

    const docsJsonRes = await request(ctx.httpServer)
      .get('/docs-json')
      .expect(200);
    const paths = (docsJsonRes.body as {paths: Record<string, unknown>}).paths;
    for (const probePath of [
      '/livez',
      '/readyz',
      '/startupz',
      '/api/livez',
      '/api/readyz',
      '/api/startupz',
    ]) {
      expect(paths[probePath]).toBeUndefined();
    }
  });

  it('allows dynamic UP/DOWN transitions for startup, readiness, and liveness via HealthStateService', async () => {
    ctx.healthStateService.setStartupDown('warming-cache');
    const startupDownRes = await request(ctx.httpServer)
      .get('/startupz')
      .expect(503);
    expect(startupDownRes.body).toEqual({
      status: 'error',
      info: {},
      error: {startup: {status: 'down', message: 'warming-cache'}},
      details: {startup: {status: 'down', message: 'warming-cache'}},
    });
    await request(ctx.httpServer).get('/livez').expect(200);
    ctx.healthStateService.setStartupUp();
    await request(ctx.httpServer).get('/startupz').expect(200);

    ctx.healthStateService.setReadinessDown('draining-for-rolling-update');
    const readyDownRes = await request(ctx.httpServer)
      .get('/readyz')
      .expect(503);
    expect(readyDownRes.body).toEqual({
      status: 'error',
      info: {taskStorage: {status: 'up'}},
      error: {
        readiness: {status: 'down', message: 'draining-for-rolling-update'},
      },
      details: {
        readiness: {status: 'down', message: 'draining-for-rolling-update'},
        taskStorage: {status: 'up'},
      },
    });
    await request(ctx.httpServer).get('/livez').expect(200);
    await request(ctx.httpServer).get('/api/tasks').expect(200);

    ctx.healthStateService.setReadinessUp();
    await request(ctx.httpServer).get('/readyz').expect(200);

    ctx.healthStateService.setLivenessDown({reason: 'unrecoverable-state'});
    const liveDownRes = await request(ctx.httpServer).get('/livez').expect(503);
    expect(liveDownRes.body).toEqual({
      status: 'error',
      info: {},
      error: {liveness: {status: 'down', reason: 'unrecoverable-state'}},
      details: {liveness: {status: 'down', reason: 'unrecoverable-state'}},
    });

    ctx.healthStateService.setLivenessUp();
    await request(ctx.httpServer).get('/livez').expect(200);
  });

  it('reflects DI-injected domain/storage readiness indicators on /readyz without affecting /livez or /startupz', async () => {
    ctx.taskUseCase.setStorageHealthy(false);

    const readyDegradedRes = await request(ctx.httpServer)
      .get('/readyz')
      .expect(503);
    expect(readyDegradedRes.headers['content-type']).toContain(
      'application/json',
    );
    expect(readyDegradedRes.headers['content-type']).not.toContain(
      'application/problem+json',
    );
    expect(readyDegradedRes.body).toEqual({
      status: 'error',
      info: {readiness: {status: 'up'}},
      error: {
        taskStorage: {status: 'down', reason: 'task-storage-unavailable'},
      },
      details: {
        readiness: {status: 'up'},
        taskStorage: {status: 'down', reason: 'task-storage-unavailable'},
      },
    });

    await request(ctx.httpServer).get('/livez').expect(200);
    await request(ctx.httpServer).get('/startupz').expect(200);

    ctx.taskUseCase.setStorageHealthy(true);
    await request(ctx.httpServer).get('/readyz').expect(200);
  });

  it('supports initialStartup/initialReadiness warmup gating and flips /readyz to 503 shutting_down while keeping /livez 200 during SIGTERM drain', async () => {
    @Module({
      imports: [
        AppCoreModule.forRoot({
          health: {
            initialStartup: 'down',
            initialReadiness: 'down',
            gracefulShutdownTimeoutMs: 100,
            logger: false,
          },
        }),
      ],
    })
    class WarmupAndDrainAppModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [WarmupAndDrainAppModule],
    }).compile();
    const drainApp = moduleRef.createNestApplication();
    drainApp.useLogger(false);
    drainApp.enableShutdownHooks();
    await drainApp.listen(0, '127.0.0.1');

    const server = drainApp.getHttpServer() as Server as SupertestTarget;
    const healthState = drainApp.get(HealthStateService);
    const healthModule = drainApp.get(HealthModule);

    try {
      await request(server).get('/livez').expect(200);
      await request(server).get('/startupz').expect(503);
      await request(server).get('/readyz').expect(503);

      healthState.setStartupUp();
      healthState.setReadinessUp();
      await request(server).get('/startupz').expect(200);
      await request(server).get('/readyz').expect(200);

      const drainPromise = healthModule.beforeApplicationShutdown('SIGTERM');

      expect(healthState.isShuttingDown()).toBe(true);
      expect(healthState.isReadinessUp()).toBe(false);
      expect(healthState.isLivenessUp()).toBe(true);

      const readyDuringDrain = await request(server).get('/readyz').expect(503);
      expect(readyDuringDrain.body).toMatchObject({status: 'shutting_down'});

      const liveDuringDrain = await request(server).get('/livez').expect(200);
      expect(liveDuringDrain.body).toMatchObject({
        status: 'ok',
        info: {liveness: {status: 'up'}},
      });
      await request(server).get('/startupz').expect(200);

      await drainPromise;
    } finally {
      await drainApp.close();
    }
  });
});
