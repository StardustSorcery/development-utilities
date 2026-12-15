import {
  ConfigurableModuleBuilder,
  type ConfigurableModuleOptionsFactory,
  type InjectionToken,
  type LoggerService,
  type ModuleMetadata,
  type Provider,
} from '@nestjs/common';
import type {
  HealthIndicatorFunction,
  HealthIndicatorStatus,
  TerminusModuleOptions,
} from '@nestjs/terminus';
import {filterExportableImports} from '../internal/module-utils.js';

export type HealthErrorLogStyle = NonNullable<
  TerminusModuleOptions['errorLogStyle']
>;

/**
 * Injection token for {@link HealthOptions} in {@link HealthModule}.
 */
export const HEALTH_MODULE_OPTIONS = Symbol('HEALTH_MODULE_OPTIONS');

/**
 * DI factory building an array of {@link HealthIndicatorFunction}s from injected NestJS providers.
 */
export interface HealthIndicatorsFactory {
  /** Factory function returning indicator functions from injected providers. */
  readonly useFactory: (
    ...args: never[]
  ) =>
    | readonly HealthIndicatorFunction[]
    | Promise<readonly HealthIndicatorFunction[]>;
  /** DI tokens injected in order into `useFactory`. */
  readonly inject?: readonly InjectionToken[];
}

/**
 * Custom health indicators specification (static array or DI factory).
 */
export type HealthIndicatorsOption =
  readonly HealthIndicatorFunction[] | HealthIndicatorsFactory;

/**
 * Runtime configuration options for {@link HealthModule} (returned by async factories).
 */
export interface HealthOptions {
  /**
   * Whether HTTP probe route mounting and shutdown draining are enabled.
   *
   * @default true
   */
  readonly enabled?: boolean;
  /**
   * Liveness Probe endpoint path (mounted at root, unaffected by `app.setGlobalPrefix`).
   *
   * @default '/livez'
   */
  readonly livenessPath?: string;
  /**
   * Readiness Probe endpoint path (mounted at root, unaffected by `app.setGlobalPrefix`).
   *
   * @default '/readyz'
   */
  readonly readinessPath?: string;
  /**
   * Startup Probe endpoint path (mounted at root, unaffected by `app.setGlobalPrefix`),
   * or `false` to disable mounting a separate startup probe endpoint.
   *
   * @default '/startupz'
   */
  readonly startupPath?: string | false;
  /**
   * Initial Liveness state at boot.
   *
   * @default 'up'
   */
  readonly initialLiveness?: HealthIndicatorStatus;
  /**
   * Initial Readiness state at boot.
   *
   * @default 'up'
   */
  readonly initialReadiness?: HealthIndicatorStatus;
  /**
   * Initial Startup state at boot.
   *
   * @default 'up'
   */
  readonly initialStartup?: HealthIndicatorStatus;
  /**
   * Additional **process-local** Liveness indicators.
   * Do **NOT** check external dependencies (databases, caches, upstream APIs) in Liveness probes;
   * register external dependency checks in {@link readinessIndicators} instead.
   */
  readonly livenessIndicators?: HealthIndicatorsOption;
  /**
   * Additional Readiness indicators (e.g. database pool, cache, downstream service connectivity).
   */
  readonly readinessIndicators?: HealthIndicatorsOption;
  /**
   * Additional Startup indicators evaluated on {@link startupPath}.
   */
  readonly startupIndicators?: HealthIndicatorsOption;
  /**
   * Milliseconds to wait during OS-signal graceful shutdown (after flipping `/readyz` to `503 shutting_down`
   * while keeping `/livez` `200 OK`) so Kubernetes EndpointsSlice / Load Balancers drain traffic.
   *
   * @default 0
   */
  readonly gracefulShutdownTimeoutMs?: number;
  /**
   * Error log output format delegated to `@nestjs/terminus`.
   *
   * @default 'json'
   */
  readonly errorLogStyle?: HealthErrorLogStyle;
  /**
   * Logger instance or boolean (`false` disables health check failure logging).
   */
  readonly logger?: LoggerService | boolean;
}

export interface HealthModuleExtras {
  /** Whether to expose {@link HealthStateService} and Terminus providers globally. */
  readonly isGlobal?: boolean;
  /** Additional NestJS modules imported into `HealthModule`'s DI scope. */
  readonly imports?: ModuleMetadata['imports'];
  /** Additional helper providers registered in `HealthModule`'s DI scope. */
  readonly extraProviders?: Provider[];
}

export const {
  ConfigurableModuleClass: HealthOptionsHostConfigurableModuleClass,
  OPTIONS_TYPE: HEALTH_OPTIONS_TYPE,
  ASYNC_OPTIONS_TYPE: HEALTH_ASYNC_OPTIONS_TYPE,
} = new ConfigurableModuleBuilder<HealthOptions>({
  optionsInjectionToken: HEALTH_MODULE_OPTIONS,
})
  .setClassMethodName('forRoot')
  .setFactoryMethodName('createHealthOptions')
  .setExtras<HealthModuleExtras>({isGlobal: false}, (definition, extras) => {
    const mergedImports = [
      ...(definition.imports ?? []),
      ...(extras.imports ?? []),
    ];
    return {
      ...definition,
      imports: mergedImports,
      providers: [
        ...(definition.providers ?? []),
        ...(extras.extraProviders ?? []),
      ],
      exports: [
        HEALTH_MODULE_OPTIONS,
        ...filterExportableImports(mergedImports),
      ],
    };
  })
  .build();

export type HealthModuleOptions = typeof HEALTH_OPTIONS_TYPE;
export type HealthModuleAsyncOptions = typeof HEALTH_ASYNC_OPTIONS_TYPE;
export type HealthOptionsFactory = ConfigurableModuleOptionsFactory<
  HealthOptions,
  'createHealthOptions'
>;
