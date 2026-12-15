import 'reflect-metadata';
import type {INestApplication} from '@nestjs/common';
import type {OpenAPIObject} from '@nestjs/swagger';
import {Test} from '@nestjs/testing';
import {HealthStateService} from '@stardustsorcery/nestjs-lib-appcore';
import {
  createTRPCClient,
  httpBatchLink,
  routerType,
  type TRPCClient,
} from '@trpc/client';
import type {Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import type request from 'supertest';
import {AppModule} from '../app.module.js';
import {TrpcErrorRecorder} from '../presentation/trpc/trpc-error.recorder.js';
import type {AppContractRouter} from '../presentation/trpc/trpc.contract.js';
import {setupExampleApi} from '../setup-app.js';
import {TaskUseCase} from '../usecase/task.usecase.js';

export type SupertestTarget = Parameters<typeof request>[0];

export interface ExampleApiTestContext {
  readonly app: INestApplication;
  readonly httpServer: SupertestTarget;
  readonly baseUrl: string;
  readonly openApiDocument: OpenAPIObject;
  readonly taskUseCase: TaskUseCase;
  readonly healthStateService: HealthStateService;
  readonly trpcErrorRecorder: TrpcErrorRecorder;
  createTrpcClient(
    headers?: Readonly<Record<string, string>>,
  ): TRPCClient<AppContractRouter>;
  close(): Promise<void>;
}

export async function createExampleApiTestContext(): Promise<ExampleApiTestContext> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleRef.createNestApplication();
  app.useLogger(false);
  const openApiDocument = setupExampleApi(app);

  await app.listen(0, '127.0.0.1');
  const server = app.getHttpServer() as Server;
  const {port} = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    app,
    httpServer: server as SupertestTarget,
    baseUrl,
    openApiDocument,
    taskUseCase: app.get(TaskUseCase),
    healthStateService: app.get(HealthStateService),
    trpcErrorRecorder: app.get(TrpcErrorRecorder),
    createTrpcClient: headers =>
      createTRPCClient({
        router: routerType<AppContractRouter>(),
        links: [
          httpBatchLink({
            url: `${baseUrl}/trpc`,
            ...(headers !== undefined ? {headers: () => ({...headers})} : {}),
          }),
        ],
      }),
    close: async () => {
      await app.close();
    },
  };
}
