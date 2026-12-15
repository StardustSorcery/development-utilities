import request from 'supertest';
import {
  createExampleApiTestContext,
  type ExampleApiTestContext,
} from './test-harness.js';

describe('AppCore Health integration (@stardustsorcery/nestjs-lib-appcore)', () => {
  let ctx: ExampleApiTestContext;

  beforeEach(async () => {
    ctx = await createExampleApiTestContext();
  });

  afterEach(async () => {
    await ctx.close();
  });

  it('exposes /livez and /readyz at root ignoring setGlobalPrefix("api") and excludes them from OpenAPI /docs-json', async () => {
    const liveRes = await request(ctx.httpServer).get('/livez').expect(200);
    expect(liveRes.headers['cache-control']).toBe('no-store');
    expect(liveRes.body).toEqual({
      status: 'ok',
      info: {liveness: {status: 'up'}},
      error: {},
      details: {liveness: {status: 'up'}},
    });

    const readyRes = await request(ctx.httpServer).get('/readyz').expect(200);
    expect(readyRes.headers['cache-control']).toBe('no-store');
    expect(readyRes.body).toEqual({
      status: 'ok',
      info: {
        readiness: {status: 'up'},
        taskStorage: {status: 'up'},
      },
      error: {},
      details: {
        readiness: {status: 'up'},
        taskStorage: {status: 'up'},
      },
    });

    // Global prefix /api must NOT apply to k8s probes
    await request(ctx.httpServer).get('/api/livez').expect(404);
    await request(ctx.httpServer).get('/api/readyz').expect(404);

    // Public Swagger / OpenAPI document must NOT include k8s internal probes
    const docsJsonRes = await request(ctx.httpServer)
      .get('/docs-json')
      .expect(200);
    const paths = (docsJsonRes.body as {paths: Record<string, unknown>}).paths;
    expect(paths['/livez']).toBeUndefined();
    expect(paths['/readyz']).toBeUndefined();
    expect(paths['/api/livez']).toBeUndefined();
    expect(paths['/api/readyz']).toBeUndefined();
  });

  it('allows the NestJS app to dynamically toggle readiness and liveness UP/DOWN via HealthStateService', async () => {
    // Drain traffic: mark readiness DOWN while keeping liveness UP and serving in-flight API calls
    ctx.healthStateService.setReadinessDown('draining-for-rolling-update');

    const readyDownRes = await request(ctx.httpServer)
      .get('/readyz')
      .expect(503);
    expect(readyDownRes.body).toEqual({
      status: 'error',
      info: {
        taskStorage: {status: 'up'},
      },
      error: {
        readiness: {status: 'down', message: 'draining-for-rolling-update'},
      },
      details: {
        readiness: {status: 'down', message: 'draining-for-rolling-update'},
        taskStorage: {status: 'up'},
      },
    });

    // Liveness stays 200 (k8s does not kill the Pod during drain) and in-flight requests still succeed
    await request(ctx.httpServer).get('/livez').expect(200);
    await request(ctx.httpServer).get('/api/tasks').expect(200);

    // Restore readiness UP
    ctx.healthStateService.setReadinessUp();
    await request(ctx.httpServer).get('/readyz').expect(200);

    // Mark liveness DOWN on unrecoverable failure -> /livez returns 503
    ctx.healthStateService.setLivenessDown({reason: 'unrecoverable-state'});
    const liveDownRes = await request(ctx.httpServer).get('/livez').expect(503);
    expect(liveDownRes.body).toEqual({
      status: 'error',
      info: {},
      error: {
        liveness: {status: 'down', reason: 'unrecoverable-state'},
      },
      details: {
        liveness: {status: 'down', reason: 'unrecoverable-state'},
      },
    });

    ctx.healthStateService.setLivenessUp();
    await request(ctx.httpServer).get('/livez').expect(200);
  });

  it('reflects DI-injected domain/storage readiness indicators on /readyz without affecting /livez', async () => {
    ctx.taskUseCase.setStorageHealthy(false);

    const readyDegradedRes = await request(ctx.httpServer)
      .get('/readyz')
      .expect(503);
    expect(readyDegradedRes.body).toEqual({
      status: 'error',
      info: {
        readiness: {status: 'up'},
      },
      error: {
        taskStorage: {status: 'down', reason: 'task-storage-unavailable'},
      },
      details: {
        readiness: {status: 'up'},
        taskStorage: {status: 'down', reason: 'task-storage-unavailable'},
      },
    });

    // Liveness probe must remain healthy when downstream dependencies fail
    await request(ctx.httpServer).get('/livez').expect(200);

    ctx.taskUseCase.setStorageHealthy(true);
    await request(ctx.httpServer).get('/readyz').expect(200);
  });
});
