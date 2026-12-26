import {
  HttpException,
  HttpStatus,
  Inject,
  Logger as NestLogger,
  Module,
  Optional,
  type BeforeApplicationShutdown,
  type DynamicModule,
  type InjectionToken,
  type OnModuleInit,
} from '@nestjs/common';
import {HttpAdapterHost, ModuleRef} from '@nestjs/core';
import {
  HealthCheckService,
  TerminusModule,
  type HealthCheckResult,
  type HealthIndicatorFunction,
  type TerminusAsyncModuleOptions,
} from '@nestjs/terminus';
import {
  resolveStaticUrlPath,
  type Logger as OtelLogger,
} from '@stardustsorcery/lib-common';
import {LOGGER_TOKEN} from '@stardustsorcery/nestjs-lib-common';
import {claimExpressMountPaths} from '../internal/express-mount.js';
import {assertSingleAsyncOption} from '../internal/module-utils.js';
import {
  HEALTH_MODULE_OPTIONS,
  HealthOptionsHostConfigurableModuleClass,
  type HealthIndicatorsFactory,
  type HealthIndicatorsOption,
  type HealthModuleAsyncOptions,
  type HealthModuleOptions,
  type HealthOptions,
} from './health-module.options.js';
import {HealthStateService} from './health-state.service.js';

const DEFAULT_LIVENESS_PATH = '/livez';
const DEFAULT_READINESS_PATH = '/readyz';
const DEFAULT_STARTUP_PATH = '/startupz';

type ProbeKind = 'liveness' | 'readiness' | 'startup';

interface ProbeResponseLike {
  readonly headersSent?: boolean | undefined;
  setHeader(name: string, value: string): unknown;
  status(code: number): {
    json(body: unknown): unknown;
  };
}

interface ExpressAppLike {
  get(
    path: string,
    handler: (
      req: unknown,
      res: ProbeResponseLike,
      next: (err?: unknown) => void,
    ) => void,
  ): unknown;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTerminusHealthCheckResult(
  value: unknown,
): value is HealthCheckResult {
  if (!isObjectRecord(value)) {
    return false;
  }
  return (
    (value.status === 'ok' ||
      value.status === 'error' ||
      value.status === 'shutting_down') &&
    isObjectRecord(value.details)
  );
}

function formatFallbackErrorDetail(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ?? `${error.name}: ${error.message}`;
  }
  return typeof error === 'string' ? error : String(error);
}

function isIndicatorsFactory(
  option: HealthIndicatorsOption,
): option is HealthIndicatorsFactory {
  return (
    !Array.isArray(option) &&
    typeof option === 'object' &&
    'useFactory' in option &&
    typeof option.useFactory === 'function'
  );
}

function assertValidShutdownTimeout(timeoutMs: number | undefined): number {
  if (timeoutMs === undefined) {
    return 0;
  }
  if (
    typeof timeoutMs !== 'number' ||
    !Number.isFinite(timeoutMs) ||
    timeoutMs < 0
  ) {
    throw new RangeError(
      `HealthModule gracefulShutdownTimeoutMs must be a non-negative finite number, received ${String(timeoutMs)}.`,
    );
  }
  return timeoutMs;
}

interface ResolvedProbePaths {
  readonly livenessPath: string;
  readonly readinessPath: string;
  readonly startupPath: string | false;
}

function resolveValidatedProbePaths(
  options: HealthOptions,
): ResolvedProbePaths {
  const livenessPath = resolveStaticUrlPath(
    options.livenessPath,
    DEFAULT_LIVENESS_PATH,
    {
      disallowRoot: true,
      label: 'HealthModule livenessPath',
    },
  );
  const readinessPath = resolveStaticUrlPath(
    options.readinessPath,
    DEFAULT_READINESS_PATH,
    {
      disallowRoot: true,
      label: 'HealthModule readinessPath',
    },
  );
  const startupPath =
    options.startupPath === false
      ? false
      : resolveStaticUrlPath(options.startupPath, DEFAULT_STARTUP_PATH, {
          disallowRoot: true,
          label: 'HealthModule startupPath',
        });

  if (livenessPath === readinessPath) {
    throw new Error(
      `HealthModule livenessPath and readinessPath must be distinct, but both resolved to "${livenessPath}".`,
    );
  }
  if (startupPath !== false) {
    if (startupPath === livenessPath) {
      throw new Error(
        `HealthModule livenessPath and startupPath must be distinct, but both resolved to "${startupPath}".`,
      );
    }
    if (startupPath === readinessPath) {
      throw new Error(
        `HealthModule readinessPath and startupPath must be distinct, but both resolved to "${startupPath}".`,
      );
    }
  }

  return {livenessPath, readinessPath, startupPath};
}

function toTerminusOptions(options: HealthOptions): TerminusAsyncModuleOptions {
  return {
    errorLogStyle: options.errorLogStyle ?? 'json',
    gracefulShutdownTimeoutMs: 0,
    ...(options.logger !== undefined ? {logger: options.logger} : {}),
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => {
    setTimeout(resolve, ms);
  });
}

@Module({})
class HealthOptionsHostModule extends HealthOptionsHostConfigurableModuleClass {}

function buildHealthDynamicModule(
  optionsHostModule: DynamicModule,
  isGlobal: boolean | undefined,
): DynamicModule {
  const terminusModule = TerminusModule.forRootAsync({
    imports: [optionsHostModule],
    inject: [HEALTH_MODULE_OPTIONS],
    useFactory: (resolved: HealthOptions) => toTerminusOptions(resolved),
  });

  return {
    module: HealthModule,
    ...(isGlobal ? {global: true} : {}),
    imports: [optionsHostModule, terminusModule],
    providers: [HealthStateService],
    exports: [HealthStateService, terminusModule],
  };
}

/**
 * Dynamic NestJS module mounting Kubernetes Liveness (`/livez`), Readiness (`/readyz`), and Startup (`/startupz`)
 * HTTP probes built on `@nestjs/terminus` alongside {@link HealthStateService} and graceful shutdown draining.
 *
 * Gracefully operates in headless drain-only mode when no HTTP adapter exists (`{ http: false }`).
 */
@Module({})
export class HealthModule implements OnModuleInit, BeforeApplicationShutdown {
  private readonly defaultLogger = new NestLogger(HealthModule.name);

  constructor(
    @Inject(HEALTH_MODULE_OPTIONS)
    private readonly options: HealthOptions,
    private readonly healthCheckService: HealthCheckService,
    private readonly healthState: HealthStateService,
    private readonly moduleRef: ModuleRef,
    @Optional()
    @Inject(LOGGER_TOKEN)
    private readonly otelLogger?: OtelLogger,
    @Optional()
    private readonly httpAdapterHost?: HttpAdapterHost,
  ) {}

  static forRoot(options: HealthModuleOptions = {}): DynamicModule {
    assertValidShutdownTimeout(options.gracefulShutdownTimeoutMs);
    if (options.enabled !== false) {
      resolveValidatedProbePaths(options);
    }
    return buildHealthDynamicModule(
      HealthOptionsHostModule.forRoot(options),
      options.isGlobal,
    );
  }

  static forRootAsync(asyncOptions: HealthModuleAsyncOptions): DynamicModule {
    assertSingleAsyncOption(HealthModule.name, asyncOptions);
    return buildHealthDynamicModule(
      HealthOptionsHostModule.forRootAsync(asyncOptions),
      asyncOptions.isGlobal,
    );
  }

  async onModuleInit(): Promise<void> {
    assertValidShutdownTimeout(this.options.gracefulShutdownTimeoutMs);
    if (this.options.enabled === false) {
      return;
    }

    const {livenessPath, readinessPath, startupPath} =
      resolveValidatedProbePaths(this.options);

    // Gracefully skip HTTP route mounting in headless { http: false } worker/job mode.
    const httpAdapter = this.httpAdapterHost?.httpAdapter;
    if (!httpAdapter) {
      return;
    }

    const adapterType = httpAdapter.getType();
    if (adapterType !== 'express') {
      throw new Error(
        `HealthModule requires the Express HTTP adapter, but received "${adapterType}".`,
      );
    }

    const expressApp = httpAdapter.getInstance<ExpressAppLike & object>();
    const candidatePaths = [
      livenessPath,
      readinessPath,
      ...(startupPath !== false ? [startupPath] : []),
    ];
    claimExpressMountPaths(expressApp, candidatePaths, HealthModule.name);

    const extraLivenessIndicators = await this.resolveIndicators(
      this.options.livenessIndicators,
    );
    const extraReadinessIndicators = await this.resolveIndicators(
      this.options.readinessIndicators,
    );
    const extraStartupIndicators =
      startupPath !== false
        ? await this.resolveIndicators(this.options.startupIndicators)
        : [];

    expressApp.get(livenessPath, (_req, res, next) => {
      this.executeProbe('liveness', res, [
        () => this.healthState.checkLiveness(),
        ...extraLivenessIndicators,
      ]).catch(next);
    });

    expressApp.get(readinessPath, (_req, res, next) => {
      this.executeProbe('readiness', res, [
        () => this.healthState.checkReadiness(),
        ...extraReadinessIndicators,
      ]).catch(next);
    });

    if (startupPath !== false) {
      expressApp.get(startupPath, (_req, res, next) => {
        this.executeProbe('startup', res, [
          () => this.healthState.checkStartup(),
          ...extraStartupIndicators,
        ]).catch(next);
      });
    }
  }

  async beforeApplicationShutdown(signal?: string): Promise<void> {
    if (this.options.enabled === false) {
      return;
    }

    this.healthState.markShuttingDown();

    const timeoutMs = assertValidShutdownTimeout(
      this.options.gracefulShutdownTimeoutMs,
    );
    if (timeoutMs <= 0 || signal === undefined) {
      return;
    }

    this.logInfo(
      `Received ${signal}; readiness set to 503 (shutting_down), awaiting ${String(timeoutMs)}ms for traffic drain`,
      {signal, drainTimeoutMs: timeoutMs},
    );
    await sleep(timeoutMs);
    this.logInfo(
      `Graceful shutdown drain timeout (${String(timeoutMs)}ms) elapsed; proceeding with shutdown`,
      {signal, drainTimeoutMs: timeoutMs},
    );
  }

  private logInfo(message: string, attributes: Record<string, unknown>): void {
    if (this.options.logger === false) {
      return;
    }
    if (typeof this.options.logger === 'object') {
      this.options.logger.log(message);
      return;
    }
    if (this.otelLogger !== undefined) {
      this.otelLogger.info(message, {
        context: HealthModule.name,
        ...attributes,
      });
      return;
    }
    this.defaultLogger.log(message);
  }

  private logError(
    message: string,
    error: unknown,
    attributes: Record<string, unknown>,
  ): void {
    if (this.options.logger === false) {
      return;
    }
    if (typeof this.options.logger === 'object') {
      this.options.logger.error(
        message,
        error !== undefined ? formatFallbackErrorDetail(error) : undefined,
      );
      return;
    }
    if (this.otelLogger !== undefined) {
      this.otelLogger.error(message, {
        context: HealthModule.name,
        ...attributes,
        ...(error !== undefined ? {error} : {}),
      });
      return;
    }
    this.defaultLogger.error(
      message,
      error !== undefined ? formatFallbackErrorDetail(error) : undefined,
    );
  }

  private isResponseSent(res: ProbeResponseLike): boolean {
    return Boolean(res.headersSent);
  }

  private resolveDependency(token: InjectionToken): unknown {
    try {
      return this.moduleRef.get<unknown>(token, {strict: true});
    } catch {
      return this.moduleRef.get<unknown>(token, {strict: false});
    }
  }

  private async resolveIndicators(
    option: HealthIndicatorsOption | undefined,
  ): Promise<readonly HealthIndicatorFunction[]> {
    if (!option) {
      return [];
    }
    if (isIndicatorsFactory(option)) {
      const injectedDeps = (option.inject ?? []).map(token =>
        this.resolveDependency(token),
      );
      const factory = option.useFactory as (
        ...args: unknown[]
      ) =>
        | readonly HealthIndicatorFunction[]
        | Promise<readonly HealthIndicatorFunction[]>;
      return factory(...injectedDeps);
    }
    return option;
  }

  private async executeProbe(
    kind: ProbeKind,
    res: ProbeResponseLike,
    indicators: readonly HealthIndicatorFunction[],
  ): Promise<void> {
    if (this.isResponseSent(res)) {
      return;
    }

    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await this.healthCheckService.check([...indicators]);
      if (this.isResponseSent(res)) {
        return;
      }

      if (kind === 'readiness' && this.healthState.isShuttingDown()) {
        res.status(HttpStatus.SERVICE_UNAVAILABLE).json({
          status: 'shutting_down',
          info: result.info,
          error: result.error,
          details: result.details,
        } satisfies HealthCheckResult);
        return;
      }

      res.status(HttpStatus.OK).json(result);
    } catch (error) {
      if (this.isResponseSent(res)) {
        return;
      }

      if (error instanceof HttpException) {
        const responseBody = error.getResponse();
        if (isTerminusHealthCheckResult(responseBody)) {
          // Terminus sets isShuttingDown=true globally across all HealthCheckService.check() calls.
          // Kubernetes requires /livez and /startupz to stay 200 OK during graceful shutdown unless an indicator failed.
          if (
            responseBody.status === 'shutting_down' &&
            (kind === 'liveness' || kind === 'startup')
          ) {
            const failedIndicators = responseBody.error ?? {};
            if (Object.keys(failedIndicators).length === 0) {
              res.status(HttpStatus.OK).json({
                status: 'ok',
                ...(responseBody.info !== undefined
                  ? {info: responseBody.info}
                  : {}),
                error: {},
                details: responseBody.details,
              } satisfies HealthCheckResult);
              return;
            }

            this.logError(
              `${kind} health check failed during shutdown: ${JSON.stringify(failedIndicators)}`,
              undefined,
              {probeKind: kind, failedIndicators},
            );
            res.status(HttpStatus.SERVICE_UNAVAILABLE).json({
              status: 'error',
              ...(responseBody.info !== undefined
                ? {info: responseBody.info}
                : {}),
              error: failedIndicators,
              details: responseBody.details,
            } satisfies HealthCheckResult);
            return;
          }

          if (kind === 'readiness' && this.healthState.isShuttingDown()) {
            res.status(HttpStatus.SERVICE_UNAVAILABLE).json({
              ...responseBody,
              status: 'shutting_down',
            } satisfies HealthCheckResult);
            return;
          }
        }

        res.status(error.getStatus()).json(responseBody);
        return;
      }

      this.logError(`Unexpected exception during ${kind} health probe`, error, {
        probeKind: kind,
      });

      res.status(HttpStatus.SERVICE_UNAVAILABLE).json({
        status: 'error',
        info: {},
        error: {
          probe: {status: 'down', message: 'Unexpected health check failure'},
        },
        details: {
          probe: {status: 'down', message: 'Unexpected health check failure'},
        },
      } satisfies HealthCheckResult);
    }
  }
}
