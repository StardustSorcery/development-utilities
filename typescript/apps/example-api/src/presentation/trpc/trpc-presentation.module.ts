import {Module} from '@nestjs/common';
import {TrpcModule} from '@stardustsorcery/nestjs-lib-appcore-trpc';
import {UseCaseModule} from '../../usecase/usecase.module.js';
import {MetaTrpcHandler} from './handlers/meta.trpc-handler.js';
import {TasksTrpcHandler} from './handlers/tasks.trpc-handler.js';
import {
  TrpcErrorRecorder,
  TrpcObservabilityModule,
} from './trpc-error.recorder.js';
import {
  ExampleTrpcContextFactory,
  TrpcRequestIdGenerator,
} from './trpc.context.js';
import {appContractRouter, type AppTrpcHandlers} from './trpc.contract.js';

@Module({
  imports: [
    UseCaseModule,
    TrpcObservabilityModule,
    TrpcModule.registerAsync({
      imports: [TrpcObservabilityModule],
      inject: [TrpcErrorRecorder],
      useFactory: (errorRecorder: TrpcErrorRecorder) => ({
        path: '/trpc',
        router: appContractRouter,
        contextFactory: ExampleTrpcContextFactory,
        handlers: {
          useFactory: (
            metaHandler: MetaTrpcHandler,
            tasksHandler: TasksTrpcHandler,
          ): AppTrpcHandlers => ({
            ping: metaHandler.ping,
            meta: metaHandler,
            tasks: tasksHandler,
          }),
          inject: [MetaTrpcHandler, TasksTrpcHandler],
        },
        onError: ({error, path}) => {
          errorRecorder.record({path, error});
        },
      }),
    }),
  ],
  providers: [
    TrpcRequestIdGenerator,
    ExampleTrpcContextFactory,
    MetaTrpcHandler,
    TasksTrpcHandler,
  ],
  exports: [TrpcObservabilityModule],
})
export class TrpcPresentationModule {}
