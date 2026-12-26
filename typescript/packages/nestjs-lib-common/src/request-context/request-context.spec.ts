import {describe, expect, it} from 'vitest';
import {
  RequestContextService,
  getRequestContext,
  getRequestId,
  runWithRequestContext,
} from './index.js';

describe('RequestContextService & ambient AsyncLocalStorage store', () => {
  it('propagates frozen RequestContext (requestId + optional W3C trace) across nested async scopes without HTTP coupling', async () => {
    const service = new RequestContextService();

    expect(service.getContext()).toBeUndefined();
    expect(service.getRequestId()).toBeUndefined();
    expect(getRequestContext()).toBeUndefined();
    expect(getRequestId()).toBeUndefined();

    const outerResult = await service.run(
      {
        requestId: 'job-outer-1',
        trace: {
          traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
          spanId: '00f067aa0ba902b7',
          traceFlags: 1,
        },
      },
      async () => {
        await Promise.resolve();
        const outerCtx = getRequestContext();
        expect(Object.isFrozen(outerCtx)).toBe(true);
        expect(Object.isFrozen(outerCtx?.trace)).toBe(true);
        expect(outerCtx).toEqual({
          requestId: 'job-outer-1',
          trace: {
            traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
            spanId: '00f067aa0ba902b7',
            traceFlags: 1,
          },
        });

        const innerId = runWithRequestContext({requestId: 'job-inner-2'}, () =>
          service.getRequestId(),
        );
        expect(innerId).toBe('job-inner-2');
        return service.getRequestId();
      },
    );

    expect(outerResult).toBe('job-outer-1');
    expect(getRequestId()).toBeUndefined();
  });
});
