import {Module} from '@nestjs/common';
import {
  AppCoreModule,
  HealthIndicatorService,
} from '@stardustsorcery/nestjs-lib-appcore';
import {AppCoreRestModule} from '@stardustsorcery/nestjs-lib-appcore-rest';
import {RestPresentationModule} from './presentation/rest/rest-presentation.module.js';
import {TrpcPresentationModule} from './presentation/trpc/trpc-presentation.module.js';
import {TaskUseCase} from './usecase/task.usecase.js';
import {UseCaseModule} from './usecase/usecase.module.js';

@Module({
  imports: [
    UseCaseModule,
    AppCoreModule.forRoot({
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
    }),
    AppCoreRestModule.forRoot(),
    RestPresentationModule,
    TrpcPresentationModule,
  ],
})
export class AppModule {}
