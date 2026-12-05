import {TRPCError} from '@trpc/server';

export const notImplemented = (): never => {
  throw new TRPCError({
    code: 'NOT_IMPLEMENTED',
    message: 'Procedure is not implemented in stub contract router.',
  });
};

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
export const stubResolver = <TOutput = never>(): (() => TOutput) =>
  notImplemented;
