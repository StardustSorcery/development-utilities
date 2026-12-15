import {initTRPC, TRPCError} from '@trpc/server';
import {z} from 'zod';
import {notImplemented} from './not-implemented.js';

describe('notImplemented', () => {
  it('throws TRPCError with code NOT_IMPLEMENTED when called directly', () => {
    expect(() => notImplemented()).toThrow(TRPCError);
    try {
      notImplemented();
    } catch (error) {
      expect(error).toBeInstanceOf(TRPCError);
      if (error instanceof TRPCError) {
        expect(error.code).toBe('NOT_IMPLEMENTED');
      }
    }
  });

  it('can be passed directly to typed query and mutation procedures as a stub resolver', async () => {
    const t = initTRPC.create({allowOutsideOfServer: true});
    const stubRouter = t.router({
      getItem: t.procedure
        .input(z.object({id: z.string()}))
        .output(z.object({id: z.string(), title: z.string()}))
        .query(notImplemented),
    });

    const caller = stubRouter.createCaller({});
    await expect(caller.getItem({id: '1'})).rejects.toMatchObject({
      code: 'NOT_IMPLEMENTED',
    });
  });
});
