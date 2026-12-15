import {
  HttpException,
  HttpStatus,
  Inject,
  Module,
  Optional,
  type DynamicModule,
  type OnModuleInit,
  type Provider,
} from '@nestjs/common';
import {HttpAdapterHost, ModuleRef} from '@nestjs/core';
import {
  HealthCheckService,
  TerminusModule,
  type HealthCheckResult,
  type HealthIndicatorFunction,
  type TerminusAsyncModuleOptions,
} from '@nestjs/terminus';
import {normalizeUrlPath} from '@stardustsorcery/lib-common';
import type {Application, Request, Response} from 'express';
import {
  HEALTH_MODULE_OPTIONS,
  type HealthIndicatorsFactory,
  type HealthIndicatorsOption,
  type HealthModuleAsyncOptions,
  type HealthModuleOptions,
} from './health-module.options.js';
import {HealthStateService} from './health-state.service.js';

const DEFAULT_LIVENESS_PATH = '/livez';
const DEFAULT_READINESS_PATH = '/readyz';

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

function toTerminusOptions(
  options: HealthModuleOptions,
): TerminusAsyncModuleOptions {
  return {
    errorLogStyle: options.errorLogStyle ?? 'json',
    ...(options.logger !== undefined ? {logger: options.logger} : {}),
    ...(options.gracefulShutdownTimeoutMs !== undefined
      ? {gracefulShutdownTimeoutMs: options.gracefulShutdownTimeoutMs}
      : {}),
  };
}

@Module({})
class HealthOptionsHostModule {}

/**
 * `@nestjs/terminus` を基盤に Kubernetes 向けの Liveness (`/livez`)・Readiness (`/readyz`) エンドポイントと
 * アプリ内から UP / DOWN を動的制御できる {@link HealthStateService} を提供する動的モジュール。
 *
 * `app.setGlobalPrefix(...)` の影響を受けないルートパスへ直接マウントし、Swagger ドキュメントも汚染しない。
 */
@Module({})
export class HealthModule implements OnModuleInit {
  constructor(
    @Inject(HEALTH_MODULE_OPTIONS)
    private readonly options: HealthModuleOptions,
    private readonly healthCheckService: HealthCheckService,
    private readonly healthState: HealthStateService,
    private readonly moduleRef: ModuleRef,
    @Optional()
    private readonly httpAdapterHost?: HttpAdapterHost,
  ) {}

  /**
   * 同期オプションで {@link HealthModule} を登録する。
   */
  static register(options: HealthModuleOptions = {}): DynamicModule {
    const optionsHostModule: DynamicModule = {
      module: HealthOptionsHostModule,
      providers: [
        {
          provide: HEALTH_MODULE_OPTIONS,
          useValue: options,
        },
      ],
      exports: [HEALTH_MODULE_OPTIONS],
    };

    const terminusModule = TerminusModule.forRootAsync({
      imports: [optionsHostModule],
      inject: [HEALTH_MODULE_OPTIONS],
      useFactory: (resolved: HealthModuleOptions) =>
        toTerminusOptions(resolved),
    });

    const providers: Provider[] = [
      HealthStateService,
      ...(options.providers ?? []),
    ];

    return {
      module: HealthModule,
      ...(options.isGlobal ? {global: true} : {}),
      imports: [optionsHostModule, terminusModule, ...(options.imports ?? [])],
      providers,
      exports: [HealthStateService, terminusModule],
    };
  }

  /**
   * 非同期ファクトリオプションで {@link HealthModule} を登録する。
   */
  static registerAsync(asyncOptions: HealthModuleAsyncOptions): DynamicModule {
    const optionsHostModule: DynamicModule = {
      module: HealthOptionsHostModule,
      imports: asyncOptions.imports ?? [],
      providers: [
        {
          provide: HEALTH_MODULE_OPTIONS,
          useFactory: asyncOptions.useFactory,
          inject: [...(asyncOptions.inject ?? [])],
        },
        ...(asyncOptions.extraProviders ?? []),
      ],
      exports: [HEALTH_MODULE_OPTIONS],
    };

    const terminusModule = TerminusModule.forRootAsync({
      imports: [optionsHostModule],
      inject: [HEALTH_MODULE_OPTIONS],
      useFactory: (resolved: HealthModuleOptions) =>
        toTerminusOptions(resolved),
    });

    return {
      module: HealthModule,
      ...(asyncOptions.isGlobal ? {global: true} : {}),
      imports: [
        optionsHostModule,
        terminusModule,
        ...(asyncOptions.imports ?? []),
      ],
      providers: [HealthStateService],
      exports: [HealthStateService, terminusModule],
    };
  }

  async onModuleInit(): Promise<void> {
    // CLI / ワーカー等のスタンドアロン ApplicationContext（HTTP サーバーなし）ではマウントをスキップする。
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

    const livenessPath = normalizeUrlPath(
      this.options.livenessPath,
      DEFAULT_LIVENESS_PATH,
    );
    const readinessPath = normalizeUrlPath(
      this.options.readinessPath,
      DEFAULT_READINESS_PATH,
    );

    if (livenessPath === readinessPath) {
      throw new Error(
        `HealthModule livenessPath and readinessPath must be distinct, but both resolved to "${livenessPath}".`,
      );
    }

    const extraLivenessIndicators = await this.resolveIndicators(
      this.options.livenessIndicators,
    );
    const extraReadinessIndicators = await this.resolveIndicators(
      this.options.readinessIndicators,
    );

    const expressApp = httpAdapter.getInstance<Application>();

    expressApp.get(livenessPath, (_req: Request, res: Response) => {
      void this.executeProbe(res, [
        () => this.healthState.checkLiveness(),
        ...extraLivenessIndicators,
      ]);
    });

    expressApp.get(readinessPath, (_req: Request, res: Response) => {
      void this.executeProbe(res, [
        () => this.healthState.checkReadiness(),
        ...extraReadinessIndicators,
      ]);
    });
  }

  private async resolveIndicators(
    option: HealthIndicatorsOption | undefined,
  ): Promise<readonly HealthIndicatorFunction[]> {
    if (!option) {
      return [];
    }

    if (isIndicatorsFactory(option)) {
      const injectedDeps: unknown[] = (option.inject ?? []).map(token =>
        this.moduleRef.get<unknown>(token, {strict: false}),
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
    res: Response,
    indicators: readonly HealthIndicatorFunction[],
  ): Promise<void> {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await this.healthCheckService.check([...indicators]);
      res.status(HttpStatus.OK).json(result);
    } catch (error) {
      if (error instanceof HttpException) {
        res.status(error.getStatus()).json(error.getResponse());
        return;
      }

      const fallbackBody: HealthCheckResult = {
        status: 'error',
        info: {},
        error: {
          probe: {
            status: 'down',
            message: 'Unexpected health check failure',
          },
        },
        details: {
          probe: {
            status: 'down',
            message: 'Unexpected health check failure',
          },
        },
      };
      res.status(HttpStatus.SERVICE_UNAVAILABLE).json(fallbackBody);
    }
  }
}
