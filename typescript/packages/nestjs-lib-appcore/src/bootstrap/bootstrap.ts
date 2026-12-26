import {
  Logger as NestLogger,
  type DynamicModule,
  type INestApplication,
  type INestApplicationContext,
  type LoggerService,
  type NestApplicationOptions,
  type ShutdownSignal,
  type Type,
} from '@nestjs/common';
import {NestFactory} from '@nestjs/core';

type RawNestContextOptions = NonNullable<
  Parameters<typeof NestFactory.createApplicationContext>[1]
>;

export type NestApplicationContextOptions = {
  readonly [K in keyof RawNestContextOptions]?: RawNestContextOptions[K];
};

export type NestHttpApplicationOptions = {
  readonly [K in keyof NestApplicationOptions]?: NestApplicationOptions[K];
};
import {NestLoggerService} from '@stardustsorcery/nestjs-lib-common';
import {
  APP_CORE_MODULE_OPTIONS,
  type AppCoreBeforeInitHook,
  type AppCoreOptions,
} from '../app-core/app-core-module.options.js';
import {AppLifecycleService} from '../app-core/app-lifecycle.service.js';

export type NestRootModule = Type<unknown> | DynamicModule;

/**
 * Options shared across `configureNestApp`, `createNestApp`, `startNestApp`, and `createNestTestApp`.
 */
export interface ConfigureNestAppOptions {
  /**
   * Logger attached to the NestJS application:
   * - `undefined` / `true` (default): attaches `NestLoggerService` from DI when present and flushes buffered logs.
   * - `false`: silences NestJS framework logging (`app.useLogger(false)`) and detaches buffered logs.
   * - `LoggerService`: attaches the custom logger and flushes buffered logs.
   */
  readonly logger?: LoggerService | boolean;
  /**
   * Whether to register OS signal shutdown hooks (`enableShutdownHooks`).
   * Pass an array of signals to restrict listened signals, or `false` to disable.
   *
   * @default true
   */
  readonly shutdownHooks?: boolean | readonly (ShutdownSignal | string)[];
  /**
   * Pre-`app.init()` HTTP application callback executed after `AppCoreModule`'s `globalPrefix`,
   * `versioning`, and `AppCoreOptions.beforeInit`.
   */
  readonly beforeInit?: AppCoreBeforeInitHook;
}

export interface CreateNestHttpAppOptions extends ConfigureNestAppOptions {
  /**
   * HTTP server mode (`true` by default). Set `false` for headless workers or portless batch jobs.
   *
   * @default true
   */
  readonly http?: true;
  /**
   * Additional options forwarded to `NestFactory.create(rootModule, { bufferLogs: true, ...nestOptions })`.
   */
  readonly nestOptions?: NestHttpApplicationOptions;
}

export interface CreateNestHeadlessAppOptions {
  /**
   * Runs as a portless `INestApplicationContext` (`NestFactory.createApplicationContext`) without opening an HTTP port.
   */
  readonly http: false;
  /**
   * Logger attached to the NestJS application context (`NestLoggerService` by default, or `false` to silence).
   */
  readonly logger?: LoggerService | boolean;
  /**
   * Whether to register OS signal shutdown hooks (`enableShutdownHooks`).
   *
   * @default true
   */
  readonly shutdownHooks?: boolean | readonly (ShutdownSignal | string)[];
  /**
   * Additional options forwarded to `NestFactory.createApplicationContext(rootModule, { bufferLogs: true, ... })`.
   */
  readonly nestContextOptions?: NestApplicationContextOptions;
}

export type CreateNestAppOptions =
  CreateNestHttpAppOptions | CreateNestHeadlessAppOptions;

export interface StartNestHttpAppOptions extends CreateNestHttpAppOptions {
  /**
   * TCP port to listen on (defaults to `Number(process.env.PORT ?? 3000)`).
   */
  readonly port?: number;
  /**
   * Optional network interface / host address passed to `app.listen(port, host)`.
   */
  readonly host?: string;
}

export type StartNestHeadlessAppOptions = CreateNestHeadlessAppOptions;

export type StartNestAppOptions =
  StartNestHttpAppOptions | StartNestHeadlessAppOptions;

function tryGetOptionalProvider<T>(
  appContext: INestApplicationContext,
  token: Type<T> | symbol,
): T | undefined {
  try {
    return appContext.get<T>(token, {strict: false});
  } catch {
    return undefined;
  }
}

function configureNestContextCore(
  appContext: INestApplicationContext,
  options: {
    readonly logger?: LoggerService | boolean;
    readonly shutdownHooks?: boolean | readonly (ShutdownSignal | string)[];
  },
): void {
  if (options.logger === false) {
    appContext.useLogger(false);
    NestLogger.detachBuffer();
  } else if (typeof options.logger === 'object') {
    appContext.useLogger(options.logger);
    appContext.flushLogs();
  } else {
    const diLogger = tryGetOptionalProvider(appContext, NestLoggerService);
    if (diLogger !== undefined) {
      appContext.useLogger(diLogger);
    }
    appContext.flushLogs();
  }

  const hooks = options.shutdownHooks;
  if (hooks !== false) {
    if (hooks !== undefined && typeof hooks !== 'boolean') {
      appContext.enableShutdownHooks([...hooks]);
    } else {
      appContext.enableShutdownHooks();
    }
  }

  const lifecycle = tryGetOptionalProvider(appContext, AppLifecycleService);
  lifecycle?.bindApplication(appContext);
}

function resolveListenPort(explicitPort?: number): number {
  if (explicitPort !== undefined) {
    if (
      !Number.isInteger(explicitPort) ||
      explicitPort < 0 ||
      explicitPort > 65535
    ) {
      throw new RangeError(
        `Invalid startNestApp port ${String(explicitPort)}: expected an integer in 0..65535.`,
      );
    }
    return explicitPort;
  }

  const envPort = process.env.PORT?.trim();
  if (envPort === undefined || envPort === '') {
    return 3000;
  }

  const parsed = Number(envPort);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    throw new RangeError(
      `Invalid PORT environment variable "${envPort}": expected an integer in 0..65535.`,
    );
  }
  return parsed;
}

/**
 * Applies the deterministic pre-`app.init()` configuration sequence onto an existing `INestApplication`:
 * 1. Attaches `NestLoggerService` (or `false` / custom `LoggerService`) and flushes buffered startup logs.
 * 2. Enables OS shutdown hooks (unless `shutdownHooks: false`).
 * 3. Binds {@link AppLifecycleService} to `app`.
 * 4. Applies `AppCoreModule`'s `globalPrefix`, `versioning`, and `AppCoreOptions.beforeInit` (e.g. `setupSwagger`).
 * 5. Executes `options.beforeInit(app)`.
 */
export async function configureNestApp(
  app: INestApplication,
  options: ConfigureNestAppOptions = {},
): Promise<INestApplication> {
  configureNestContextCore(app, options);

  const appCoreOptions = tryGetOptionalProvider<AppCoreOptions>(
    app,
    APP_CORE_MODULE_OPTIONS,
  );

  if (appCoreOptions?.globalPrefix !== undefined) {
    app.setGlobalPrefix(
      appCoreOptions.globalPrefix,
      appCoreOptions.globalPrefixOptions,
    );
  }

  if (appCoreOptions?.versioning !== undefined) {
    app.enableVersioning(appCoreOptions.versioning);
  }

  if (appCoreOptions?.beforeInit !== undefined) {
    await appCoreOptions.beforeInit(app);
  }

  if (options.beforeInit !== undefined) {
    await options.beforeInit(app);
  }

  return app;
}

/**
 * Creates, configures, and initializes (`init()`) a NestJS HTTP `INestApplication` (default)
 * or a portless headless `INestApplicationContext` (`{ http: false }`) without binding a TCP port.
 */
export function createNestApp(
  rootModule: NestRootModule,
  options?: CreateNestHttpAppOptions,
): Promise<INestApplication>;
export function createNestApp(
  rootModule: NestRootModule,
  options: CreateNestHeadlessAppOptions,
): Promise<INestApplicationContext>;
export async function createNestApp(
  rootModule: NestRootModule,
  options: CreateNestAppOptions = {},
): Promise<INestApplication | INestApplicationContext> {
  if (options.http === false) {
    const contextOptions: NestApplicationContextOptions = {
      bufferLogs: true,
      ...options.nestContextOptions,
    };
    const appContext = await NestFactory.createApplicationContext(
      rootModule,
      contextOptions,
    );
    configureNestContextCore(appContext, options);
    await appContext.init();
    return appContext;
  }

  const appOptions: NestHttpApplicationOptions = {
    bufferLogs: true,
    ...options.nestOptions,
  };
  const app = await NestFactory.create(rootModule, appOptions);
  await configureNestApp(app, options);
  await app.init();
  return app;
}

/**
 * Unified NestJS process entrypoint:
 * - Default (`http !== false`): creates, configures (`configureNestApp`), initializes, and listens on `options.port ?? process.env.PORT ?? 3000`.
 * - Headless (`{ http: false }`): creates, configures, and initializes a portless `INestApplicationContext` for workers and batch jobs.
 */
export function startNestApp(
  rootModule: NestRootModule,
  options?: StartNestHttpAppOptions,
): Promise<INestApplication>;
export function startNestApp(
  rootModule: NestRootModule,
  options: StartNestHeadlessAppOptions,
): Promise<INestApplicationContext>;
export async function startNestApp(
  rootModule: NestRootModule,
  options: StartNestAppOptions = {},
): Promise<INestApplication | INestApplicationContext> {
  if (options.http === false) {
    return createNestApp(rootModule, options);
  }

  const port = resolveListenPort(options.port);
  const app = await createNestApp(rootModule, options);
  if (options.host !== undefined) {
    await app.listen(port, options.host);
  } else {
    await app.listen(port);
  }
  return app;
}
