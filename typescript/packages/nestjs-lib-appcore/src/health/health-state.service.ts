import {Inject, Injectable, Optional} from '@nestjs/common';
import {
  HealthIndicatorService,
  type HealthIndicatorResult,
  type HealthIndicatorStatus,
} from '@nestjs/terminus';
import {
  HEALTH_MODULE_OPTIONS,
  type HealthOptions,
} from './health-module.options.js';

/**
 * Additional metadata attached to a health state indicator (`status` key is reserved by `@nestjs/terminus`).
 */
export type HealthStateMetadata = Readonly<
  Record<string, unknown> & {readonly status?: never}
>;

function normalizeDetails(
  details?: HealthStateMetadata | string,
): Record<string, unknown> | undefined {
  if (details === undefined) {
    return undefined;
  }
  if (typeof details === 'string') {
    return {message: details};
  }
  const {status: _reserved, ...rest} = details as Record<string, unknown>;
  return rest;
}

/**
 * Service controlling dynamic Kubernetes Liveness, Readiness, Startup, and graceful-shutdown draining states
 * from within a NestJS application.
 */
@Injectable()
export class HealthStateService {
  private livenessStatus: HealthIndicatorStatus;
  private livenessDetails: Record<string, unknown> | undefined;
  private readinessStatus: HealthIndicatorStatus;
  private readinessDetails: Record<string, unknown> | undefined;
  private startupStatus: HealthIndicatorStatus;
  private startupDetails: Record<string, unknown> | undefined;
  private shuttingDown = false;

  constructor(
    private readonly healthIndicatorService: HealthIndicatorService,
    @Optional()
    @Inject(HEALTH_MODULE_OPTIONS)
    options?: HealthOptions,
  ) {
    this.livenessStatus = options?.initialLiveness ?? 'up';
    this.readinessStatus = options?.initialReadiness ?? 'up';
    this.startupStatus = options?.initialStartup ?? 'up';
  }

  /** Marks Liveness as `up` (healthy). */
  setLivenessUp(details?: HealthStateMetadata | string): void {
    this.livenessStatus = 'up';
    this.livenessDetails = normalizeDetails(details);
  }

  /** Marks Liveness as `down` (unrecoverable process state; Pod restart target). */
  setLivenessDown(details?: HealthStateMetadata | string): void {
    this.livenessStatus = 'down';
    this.livenessDetails = normalizeDetails(details);
  }

  /** Marks Readiness as `up` (ready to accept traffic, unless currently shutting down). */
  setReadinessUp(details?: HealthStateMetadata | string): void {
    this.readinessStatus = 'up';
    this.readinessDetails = normalizeDetails(details);
  }

  /** Marks Readiness as `down` (temporarily unable to accept traffic; removed from Service endpoints). */
  setReadinessDown(details?: HealthStateMetadata | string): void {
    this.readinessStatus = 'down';
    this.readinessDetails = normalizeDetails(details);
  }

  /** Marks Startup as `up` (application initialization completed). */
  setStartupUp(details?: HealthStateMetadata | string): void {
    this.startupStatus = 'up';
    this.startupDetails = normalizeDetails(details);
  }

  /** Marks Startup as `down` (application still initializing or failed startup check). */
  setStartupDown(details?: HealthStateMetadata | string): void {
    this.startupStatus = 'down';
    this.startupDetails = normalizeDetails(details);
  }

  /**
   * Marks the application as shutting down / draining traffic.
   * Immediately causes {@link isReadinessUp} to return `false` while leaving {@link isLivenessUp} intact.
   */
  markShuttingDown(): void {
    this.shuttingDown = true;
  }

  /** Returns whether the application has entered graceful shutdown / traffic draining. */
  isShuttingDown(): boolean {
    return this.shuttingDown;
  }

  /** Returns whether Liveness is currently `up`. */
  isLivenessUp(): boolean {
    return this.livenessStatus === 'up';
  }

  /** Returns whether Readiness is currently `up` AND the application is not shutting down. */
  isReadinessUp(): boolean {
    return this.readinessStatus === 'up' && !this.shuttingDown;
  }

  /** Returns whether Startup is currently `up`. */
  isStartupUp(): boolean {
    return this.startupStatus === 'up';
  }

  /** Builds a `@nestjs/terminus` Liveness indicator result. */
  checkLiveness(key = 'liveness'): HealthIndicatorResult {
    const indicator = this.healthIndicatorService.check(key);
    return this.livenessStatus === 'up'
      ? indicator.up(this.livenessDetails)
      : indicator.down(this.livenessDetails);
  }

  /** Builds a `@nestjs/terminus` Readiness indicator result. */
  checkReadiness(key = 'readiness'): HealthIndicatorResult {
    const indicator = this.healthIndicatorService.check(key);
    return this.readinessStatus === 'up'
      ? indicator.up(this.readinessDetails)
      : indicator.down(this.readinessDetails);
  }

  /** Builds a `@nestjs/terminus` Startup indicator result. */
  checkStartup(key = 'startup'): HealthIndicatorResult {
    const indicator = this.healthIndicatorService.check(key);
    return this.startupStatus === 'up'
      ? indicator.up(this.startupDetails)
      : indicator.down(this.startupDetails);
  }
}
