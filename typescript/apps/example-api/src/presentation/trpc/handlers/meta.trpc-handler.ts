import {Injectable} from '@nestjs/common';
import type {
  TrpcPingOutputDto,
  TrpcWhoamiDto,
} from '../../schemas/task.schemas.js';
import type {ExampleTrpcContext} from '../trpc.context.js';
import type {MetaTrpcHandlers, PingProcedureHandler} from '../trpc.contract.js';

interface InternalPingSnapshot extends TrpcPingOutputDto {
  readonly internalRuntimeTag: string;
}

@Injectable()
export class MetaTrpcHandler implements MetaTrpcHandlers {
  private readonly internalTag = 'internal-only';

  ping(_opts: Parameters<PingProcedureHandler>[0]): InternalPingSnapshot {
    return {
      ok: true,
      timestamp: new Date().toISOString(),
      internalRuntimeTag: this.internalTag,
    };
  }

  whoami({ctx}: {ctx: ExampleTrpcContext}): TrpcWhoamiDto {
    return {
      requestId: ctx.requestId,
      actorId: ctx.actorId ?? null,
      role: ctx.role,
    };
  }
}
