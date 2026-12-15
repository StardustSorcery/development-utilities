import {Module} from '@nestjs/common';
import {bindHandlerMethod} from '@stardustsorcery/lib-trpc';
import {
  TrpcModule,
  type TrpcOptions,
} from '@stardustsorcery/nestjs-lib-appcore-trpc';
import {UseCaseModule} from '../../usecase/usecase.module.js';
import {MetaTrpcHandler} from './handlers/meta.trpc-handler.js';
import {TasksTrpcHandler} from './handlers/tasks.trpc-handler.js';
import {ExampleTrpcContextFactory} from './trpc.context.js';
import {
  appContractRouter,
  type AppContractRouter,
  type AppTrpcHandlers,
} from './trpc.contract.js';

export const exampleTrpcOptions: TrpcOptions<AppContractRouter> = {
  path: '/trpc',
  router: appContractRouter,
  contextFactory: ExampleTrpcContextFactory,
  handlers: {
    useFactory: (
      metaHandler: MetaTrpcHandler,
      tasksHandler: TasksTrpcHandler,
    ): AppTrpcHandlers => ({
      ping: bindHandlerMethod(metaHandler, 'ping'),
      meta: metaHandler,
      tasks: tasksHandler,
    }),
    inject: [MetaTrpcHandler, TasksTrpcHandler],
  },
};

@Module({
  imports: [UseCaseModule, TrpcModule.forRoot(exampleTrpcOptions)],
  providers: [ExampleTrpcContextFactory, MetaTrpcHandler, TasksTrpcHandler],
})
export class TrpcPresentationModule {}
