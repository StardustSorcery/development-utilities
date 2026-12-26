import type {DynamicModule, INestApplication, Type} from '@nestjs/common';
import {Test, type TestingModuleBuilder} from '@nestjs/testing';
import type {Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {
  configureNestApp,
  type ConfigureNestAppOptions,
} from '../bootstrap/bootstrap.js';

export type NestTestTarget =
  Type<unknown> | DynamicModule | TestingModuleBuilder;

/**
 * Options for {@link createNestTestApp}.
 */
export interface CreateNestTestAppOptions extends ConfigureNestAppOptions {
  /**
   * Optional callback to override providers/guards/interceptors on the `TestingModuleBuilder` before compilation.
   */
  readonly customizeBuilder?: (
    builder: TestingModuleBuilder,
  ) => TestingModuleBuilder;
}

/**
 * Running integration-test NestJS HTTP application bound to an ephemeral loopback port (`127.0.0.1:0`).
 */
export interface NestTestApp {
  /** Initialized `INestApplication` instance. */
  readonly app: INestApplication;
  /** Loopback origin URL (`http://127.0.0.1:<ephemeralPort>`). */
  readonly baseUrl: string;
  /** Convenience WHATWG `fetch` helper resolving relative paths against {@link baseUrl}. */
  fetch(path: string | URL, init?: RequestInit): Promise<Response>;
  /** Cleanly shuts down the test application (`app.close()`). */
  close(): Promise<void>;
}

function isTestingModuleBuilder(
  target: NestTestTarget,
): target is TestingModuleBuilder {
  return (
    typeof target === 'object' &&
    'compile' in target &&
    typeof target.compile === 'function'
  );
}

/**
 * Compiles a NestJS root module (or pre-configured `TestingModuleBuilder`), runs the exact same
 * {@link configureNestApp} pipeline as production (`logger: false` and `shutdownHooks: false` by default),
 * and listens on `127.0.0.1:0`.
 */
export async function createNestTestApp(
  target: NestTestTarget,
  options: CreateNestTestAppOptions = {},
): Promise<NestTestApp> {
  const initialBuilder = isTestingModuleBuilder(target)
    ? target
    : Test.createTestingModule({imports: [target]});
  const finalBuilder =
    options.customizeBuilder !== undefined
      ? options.customizeBuilder(initialBuilder)
      : initialBuilder;

  const moduleRef = await finalBuilder.compile();
  const app = moduleRef.createNestApplication();

  await configureNestApp(app, {
    logger: options.logger ?? false,
    shutdownHooks: options.shutdownHooks ?? false,
    ...(options.beforeInit !== undefined
      ? {beforeInit: options.beforeInit}
      : {}),
  });

  await app.listen(0, '127.0.0.1');
  const server = app.getHttpServer() as Server;
  const {port} = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${String(port)}`;

  return {
    app,
    baseUrl,
    fetch: (path: string | URL, init?: RequestInit) =>
      globalThis.fetch(new URL(path, baseUrl), init),
    close: () => app.close(),
  };
}
