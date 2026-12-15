import {HealthIndicatorService} from '@nestjs/terminus';
import {describe, expect, it} from 'vitest';
import {HealthStateService} from './health-state.service.js';

describe('HealthStateService', () => {
  it('defaults liveness, readiness, and startup to up and allows independent UP/DOWN transitions', () => {
    const service = new HealthStateService(new HealthIndicatorService());

    expect(service.isLivenessUp()).toBe(true);
    expect(service.isReadinessUp()).toBe(true);
    expect(service.isStartupUp()).toBe(true);
    expect(service.isShuttingDown()).toBe(false);
    expect(service.checkLiveness()).toEqual({liveness: {status: 'up'}});
    expect(service.checkReadiness()).toEqual({readiness: {status: 'up'}});
    expect(service.checkStartup()).toEqual({startup: {status: 'up'}});

    service.setReadinessDown('draining');
    expect(service.isLivenessUp()).toBe(true);
    expect(service.isReadinessUp()).toBe(false);
    expect(service.checkReadiness()).toEqual({
      readiness: {status: 'down', message: 'draining'},
    });

    service.setReadinessUp({warmedUp: true});
    expect(service.isReadinessUp()).toBe(true);
    expect(service.checkReadiness()).toEqual({
      readiness: {status: 'up', warmedUp: true},
    });

    service.setStartupDown('loading-migrations');
    expect(service.isStartupUp()).toBe(false);
    expect(service.checkStartup('boot')).toEqual({
      boot: {status: 'down', message: 'loading-migrations'},
    });

    service.setStartupUp({migrationsApplied: 12});
    expect(service.isStartupUp()).toBe(true);
    expect(service.checkStartup('boot')).toEqual({
      boot: {status: 'up', migrationsApplied: 12},
    });

    service.setLivenessDown({reason: 'event-loop-blocked'});
    expect(service.isLivenessUp()).toBe(false);
    expect(service.checkLiveness('app')).toEqual({
      app: {status: 'down', reason: 'event-loop-blocked'},
    });

    service.setLivenessUp('recovered');
    expect(service.isLivenessUp()).toBe(true);
    expect(service.checkLiveness('app')).toEqual({
      app: {status: 'up', message: 'recovered'},
    });
  });

  it('respects initial states and flips isReadinessUp() to false on markShuttingDown while keeping isLivenessUp() true', () => {
    const service = new HealthStateService(new HealthIndicatorService(), {
      initialLiveness: 'up',
      initialReadiness: 'down',
      initialStartup: 'down',
    });

    expect(service.isLivenessUp()).toBe(true);
    expect(service.isReadinessUp()).toBe(false);
    expect(service.isStartupUp()).toBe(false);

    service.setStartupUp();
    service.setReadinessUp();
    expect(service.isReadinessUp()).toBe(true);

    service.markShuttingDown();
    expect(service.isShuttingDown()).toBe(true);
    expect(service.isReadinessUp()).toBe(false);
    expect(service.isLivenessUp()).toBe(true);
    expect(service.isStartupUp()).toBe(true);
  });
});
