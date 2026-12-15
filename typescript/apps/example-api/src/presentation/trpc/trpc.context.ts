import {Injectable} from '@nestjs/common';
import {RequestContextService} from '@stardustsorcery/nestjs-lib-appcore';
import type {
  CreateExpressContextOptions,
  TrpcContextFactory,
} from '@stardustsorcery/nestjs-lib-appcore-trpc';
import type {CallerRole} from '../schemas/task.schemas.js';

export interface ExampleTrpcContext {
  readonly requestId: string;
  readonly actorId: string | undefined;
  readonly role: CallerRole;
}

function readNormalizedHeader(
  value: string | string[] | undefined,
): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  const trimmed = raw?.trim();
  return trimmed !== undefined && trimmed !== '' ? trimmed : undefined;
}

@Injectable()
export class ExampleTrpcContextFactory implements TrpcContextFactory<ExampleTrpcContext> {
  constructor(private readonly requestContext: RequestContextService) {}

  createContext({req}: CreateExpressContextOptions): ExampleTrpcContext {
    const actorId = readNormalizedHeader(req.headers['x-actor-id']);

    return {
      requestId: this.requestContext.getRequestId() ?? 'unknown',
      actorId,
      role: actorId !== undefined ? 'member' : 'anonymous',
    };
  }
}
