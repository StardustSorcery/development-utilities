import {Injectable, Module} from '@nestjs/common';
import {isBaseError} from '@stardustsorcery/lib-common';
import type {TRPCError} from '@trpc/server';

export interface TrpcErrorRecord {
  readonly path: string | undefined;
  readonly code: TRPCError['code'];
  readonly message: string;
  readonly isDomainError: boolean;
  readonly causeName: string | undefined;
  readonly retryable: boolean | undefined;
}

@Injectable()
export class TrpcErrorRecorder {
  private readonly records: TrpcErrorRecord[] = [];

  record(params: {
    readonly path: string | undefined;
    readonly error: TRPCError;
  }): void {
    const {path, error} = params;
    const cause = error.cause;
    const domainError = isBaseError(cause) ? cause : undefined;

    this.records.push({
      path,
      code: error.code,
      message: error.message,
      isDomainError: domainError !== undefined,
      causeName: domainError?.name,
      retryable: domainError?.retryable,
    });
  }

  getEntries(): readonly TrpcErrorRecord[] {
    return [...this.records];
  }

  clear(): void {
    this.records.length = 0;
  }
}

@Module({
  providers: [TrpcErrorRecorder],
  exports: [TrpcErrorRecorder],
})
export class TrpcObservabilityModule {}
