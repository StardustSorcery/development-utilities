import 'reflect-metadata';
import {HealthIndicatorService} from '@nestjs/terminus';
import {HealthStateService} from './health-state.service.js';

describe('HealthStateService', () => {
  it('defaults both liveness and readiness to up and allows independent UP/DOWN transitions', () => {
    const service = new HealthStateService(new HealthIndicatorService());

    expect(service.isLivenessUp()).toBe(true);
    expect(service.isReadinessUp()).toBe(true);
    expect(service.checkLiveness()).toEqual({liveness: {status: 'up'}});
    expect(service.checkReadiness()).toEqual({readiness: {status: 'up'}});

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

  it('respects initialLiveness and initialReadiness options', () => {
    const service = new HealthStateService(new HealthIndicatorService(), {
      initialLiveness: 'up',
      initialReadiness: 'down',
    });

    expect(service.isLivenessUp()).toBe(true);
    expect(service.isReadinessUp()).toBe(false);
    expect(service.checkReadiness()).toEqual({readiness: {status: 'down'}});
  });
});
