import {Module} from '@nestjs/common';
import {
  AppCoreModule,
  HealthIndicatorService,
  type AppCoreModuleOptions,
} from '@stardustsorcery/nestjs-lib-appcore';
import {
  RestModule,
  setupSwagger,
  type SwaggerSetupOptions,
} from '@stardustsorcery/nestjs-lib-rest';
import {RestPresentationModule} from './presentation/rest/rest-presentation.module.js';
import {TrpcPresentationModule} from './presentation/trpc/trpc-presentation.module.js';
import {TaskUseCase} from './usecase/task.usecase.js';
import {UseCaseModule} from './usecase/usecase.module.js';

export const exampleSwaggerOptions: SwaggerSetupOptions = {
  title: 'Example API',
  description:
    'Reference NestJS REST + tRPC API built on @stardustsorcery packages',
  version: '1.0.0',
  path: '/docs',
  configureDocument: builder =>
    builder.addTag('Tasks', 'Task CRUD endpoints').addBearerAuth(),
};

export const exampleAppCoreOptions: AppCoreModuleOptions = {
  serviceName: 'example-api',
  globalPrefix: 'api',
  beforeInit: app => {
    setupSwagger(app, exampleSwaggerOptions);
  },
  imports: [UseCaseModule],
  health: {
    gracefulShutdownTimeoutMs: 5000,
    readinessIndicators: {
      useFactory: (
        taskUseCase: TaskUseCase,
        indicatorService: HealthIndicatorService,
      ) => [
        () => {
          const indicator = indicatorService.check('taskStorage');
          return taskUseCase.isStorageHealthy()
            ? indicator.up()
            : indicator.down({reason: 'task-storage-unavailable'});
        },
      ],
      inject: [TaskUseCase, HealthIndicatorService],
    },
  },
};

@Module({
  imports: [
    UseCaseModule,
    AppCoreModule.forRoot(exampleAppCoreOptions),
    RestModule.forRoot(),
    RestPresentationModule,
    TrpcPresentationModule,
  ],
})
export class AppModule {}
