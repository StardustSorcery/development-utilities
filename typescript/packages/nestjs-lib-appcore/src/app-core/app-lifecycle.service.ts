import {
  Inject,
  Injectable,
  Optional,
  type BeforeApplicationShutdown,
  type INestApplicationContext,
} from '@nestjs/common';
import type {Logger as OtelLogger} from '@stardustsorcery/lib-common';
import {LOGGER_TOKEN} from '@stardustsorcery/nestjs-lib-common';
import {HealthStateService} from '../health/health-state.service.js';

type ClosableApplicationContext = INestApplicationContext & {
  close(signal?: string): Promise<void>;
};

/**
 * Application-layer lifecycle controller enabling programmatic graceful shutdown
 * (e.g. from an admin control REST `/exit` endpoint or a completed batch job)
 * without raw `process.exit()`.
 *
 * Calling {@link AppLifecycleService.requestShutdown} immediately marks readiness as draining
 * (`503 shutting_down`) and closes the attached `INestApplication` / `INestApplicationContext`
 * through all NestJS `OnModuleDestroy` -> `BeforeApplicationShutdown` -> `dispose()` -> `OnApplicationShutdown` hooks.
 */
@Injectable()
export class AppLifecycleService implements BeforeApplicationShutdown {
  private boundApp: ClosableApplicationContext | undefined;
  private shuttingDown = false;
  private shutdownPromise: Promise<void> | undefined;

  constructor(
    @Optional()
    private readonly healthState?: HealthStateService,
    @Optional()
    @Inject(LOGGER_TOKEN)
    private readonly otelLogger?: OtelLogger,
  ) {}

  /**
   * Binds the active `INestApplication` or `INestApplicationContext` instance.
   * Called automatically by `configureNestApp`, `createNestApp`, `startNestApp`, and `createNestTestApp`.
   */
  bindApplication(app: INestApplicationContext): void {
    this.boundApp = app;
  }

  /**
   * Returns whether graceful shutdown / traffic draining has been initiated (either via OS signal or {@link requestShutdown}).
   */
  isShuttingDown(): boolean {
    return this.shuttingDown || (this.healthState?.isShuttingDown() ?? false);
  }

  /**
   * Gracefully drains readiness and closes the attached NestJS application through all lifecycle shutdown hooks.
   * Idempotent: concurrent callers share the same shutdown promise.
   */
  requestShutdown(reason?: string): Promise<void> {
    this.shuttingDown = true;
    this.healthState?.markShuttingDown();

    if (this.shutdownPromise !== undefined) {
      return this.shutdownPromise;
    }

    const targetApp = this.boundApp;
    if (targetApp === undefined) {
      return Promise.reject(
        new Error(
          'AppLifecycleService is not bound to a NestJS application instance. Bootstrap via startNestApp, createNestApp, configureNestApp, or createNestTestApp, or call bindApplication(app).',
        ),
      );
    }

    const trimmedReason =
      reason !== undefined && reason.trim() !== '' ? reason.trim() : undefined;

    this.otelLogger?.info('Programmatic application shutdown requested', {
      context: AppLifecycleService.name,
      ...(trimmedReason !== undefined ? {reason: trimmedReason} : {}),
    });

    const signalLabel = trimmedReason ?? 'AppLifecycleService.requestShutdown';
    this.shutdownPromise = targetApp.close(signalLabel);
    return this.shutdownPromise;
  }

  beforeApplicationShutdown(_signal?: string): void {
    this.shuttingDown = true;
  }
}
