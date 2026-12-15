import {Injectable} from '@nestjs/common';
import type {
  CreateExpressContextOptions,
  TrpcContextFactory,
} from '@stardustsorcery/nestjs-lib-appcore-trpc';
import {randomUUID} from 'node:crypto';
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
export class TrpcRequestIdGenerator {
  nextId(): string {
    return randomUUID();
  }
}

@Injectable()
export class ExampleTrpcContextFactory implements TrpcContextFactory<ExampleTrpcContext> {
  constructor(private readonly requestIdGenerator: TrpcRequestIdGenerator) {}

  createContext({req}: CreateExpressContextOptions): ExampleTrpcContext {
    const requestId =
      readNormalizedHeader(req.headers['x-request-id']) ??
      this.requestIdGenerator.nextId();
    const actorId = readNormalizedHeader(req.headers['x-actor-id']);

    return {
      requestId,
      actorId,
      role: actorId !== undefined ? 'member' : 'anonymous',
    };
  }
}
