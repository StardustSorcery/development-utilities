import {implementRouter, stubQuery} from '@stardustsorcery/lib-trpc';
import {localLink, type TRPCClient} from '@trpc/client';
import {initTRPC} from '@trpc/server';
import type {ReactElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe, expect, it} from 'vitest';
import {z} from 'zod';
import {createTrpcClientContext, createWebTrpcClient} from '../index.js';

const coreT = initTRPC.create();
const coreContractRouter = coreT.router({
  ping: stubQuery(coreT.procedure.output(z.string())),
});
type CoreRouter = typeof coreContractRouter;

const billingT = initTRPC.create();
const billingContractRouter = billingT.router({
  plan: stubQuery(billingT.procedure.output(z.object({tier: z.string()}))),
});
type BillingRouter = typeof billingContractRouter;

const DefaultCoreTrpcSuite = createTrpcClientContext<CoreRouter>();
const {
  TrpcClientProvider: DefaultTrpcClientProvider,
  useTrpcClient: useDefaultTrpcClient,
} = DefaultCoreTrpcSuite;

const CoreTrpcSuite = createTrpcClientContext<CoreRouter>({
  displayName: 'CoreTrpc',
});
const {TrpcClientProvider: CoreTrpcProvider, useTrpcClient: useCoreTrpcClient} =
  CoreTrpcSuite;

const BillingTrpcSuite = createTrpcClientContext<BillingRouter>({
  displayName: 'BillingTrpc',
});
const {
  TrpcClientProvider: BillingTrpcProvider,
  useTrpcClient: useBillingTrpcClient,
} = BillingTrpcSuite;

const SuffixedSuite = createTrpcClientContext<CoreRouter>({
  displayName: '  AnalyticsTrpcProvider  ',
});

function createCoreTestClient(reply: string): TRPCClient<CoreRouter> {
  const router = implementRouter(coreContractRouter, {
    ping: () => reply,
  });
  return createWebTrpcClient<CoreRouter>({
    links: [
      localLink({
        router,
        createContext: () => Promise.resolve({}),
      }),
    ],
  });
}

function createBillingTestClient(tier: string): TRPCClient<BillingRouter> {
  const router = implementRouter(billingContractRouter, {
    plan: () => ({tier}),
  });
  return createWebTrpcClient<BillingRouter>({
    links: [
      localLink({
        router,
        createContext: () => Promise.resolve({}),
      }),
    ],
  });
}

function CaptureDefaultClient({
  label,
  onCapture,
}: {
  readonly label: string;
  readonly onCapture: (client: TRPCClient<CoreRouter>) => void;
}): ReactElement {
  const client = useDefaultTrpcClient();
  onCapture(client);
  return <span>{label}</span>;
}

function MultiServiceConsumer({
  onCapture,
}: {
  readonly onCapture: (clients: {
    readonly core: TRPCClient<CoreRouter>;
    readonly billing: TRPCClient<BillingRouter>;
  }) => void;
}): ReactElement {
  const core = useCoreTrpcClient();
  const billing = useBillingTrpcClient();
  onCapture({core, billing});
  return <div>multi-ok</div>;
}

function UnmountedDefaultConsumer(): ReactElement {
  useDefaultTrpcClient();
  return <span>unreachable</span>;
}

function UnmountedBillingConsumer(): ReactElement {
  useBillingTrpcClient();
  return <span>unreachable</span>;
}

describe('createTrpcClientContext', () => {
  it('returns a frozen { TrpcClientProvider, useTrpcClient } suite with clean React DevTools displayNames', () => {
    expect(Object.isFrozen(DefaultCoreTrpcSuite)).toBe(true);
    expect(Object.isFrozen(CoreTrpcSuite)).toBe(true);
    expect(
      (DefaultTrpcClientProvider as {readonly displayName?: string})
        .displayName,
    ).toBe('TrpcClientProvider');
    expect(
      (CoreTrpcProvider as {readonly displayName?: string}).displayName,
    ).toBe('CoreTrpcProvider');
    expect(
      (BillingTrpcProvider as {readonly displayName?: string}).displayName,
    ).toBe('BillingTrpcProvider');
    expect(
      (
        SuffixedSuite.TrpcClientProvider as {
          readonly displayName?: string;
        }
      ).displayName,
    ).toBe('AnalyticsTrpcProvider');
  });

  it('provides the bound TRPCClient to descendants and supports nested provider overrides', async () => {
    const outerClient = createCoreTestClient('pong-outer');
    const innerClient = createCoreTestClient('pong-inner');

    let capturedOuter: TRPCClient<CoreRouter> | undefined;
    let capturedInner: TRPCClient<CoreRouter> | undefined;

    const html = renderToStaticMarkup(
      <DefaultTrpcClientProvider client={outerClient}>
        <CaptureDefaultClient
          label="outer"
          onCapture={client => {
            capturedOuter = client;
          }}
        />
        <DefaultTrpcClientProvider client={innerClient}>
          <CaptureDefaultClient
            label="inner"
            onCapture={client => {
              capturedInner = client;
            }}
          />
        </DefaultTrpcClientProvider>
      </DefaultTrpcClientProvider>,
    );

    expect(html).toBe('<span>outer</span><span>inner</span>');
    expect(capturedOuter).toBe(outerClient);
    expect(capturedInner).toBe(innerClient);
    await expect(capturedOuter?.ping.query()).resolves.toBe('pong-outer');
    await expect(capturedInner?.ping.query()).resolves.toBe('pong-inner');
  });

  it('isolates multiple typed tRPC contexts in multi-service React trees without collision', async () => {
    const coreClient = createCoreTestClient('core-healthy');
    const billingClient = createBillingTestClient('enterprise');

    let captured:
      | {
          readonly core: TRPCClient<CoreRouter>;
          readonly billing: TRPCClient<BillingRouter>;
        }
      | undefined;

    const html = renderToStaticMarkup(
      <CoreTrpcProvider client={coreClient}>
        <BillingTrpcProvider client={billingClient}>
          <MultiServiceConsumer
            onCapture={clients => {
              captured = clients;
            }}
          />
        </BillingTrpcProvider>
      </CoreTrpcProvider>,
    );

    expect(html).toBe('<div>multi-ok</div>');
    expect(captured?.core).toBe(coreClient);
    expect(captured?.billing).toBe(billingClient);
    await expect(captured?.core.ping.query()).resolves.toBe('core-healthy');
    await expect(captured?.billing.plan.query()).resolves.toEqual({
      tier: 'enterprise',
    });
  });

  it('throws a descriptive error when useTrpcClient is invoked outside its matching TrpcClientProvider', () => {
    expect(() => renderToStaticMarkup(<UnmountedDefaultConsumer />)).toThrow(
      'useTrpcClient must be used within a TrpcClientProvider.',
    );

    const coreClient = createCoreTestClient('core-only');
    expect(() =>
      renderToStaticMarkup(
        <CoreTrpcProvider client={coreClient}>
          <UnmountedBillingConsumer />
        </CoreTrpcProvider>,
      ),
    ).toThrow(
      'useTrpcClient must be used within a TrpcClientProvider (BillingTrpc).',
    );
  });
});
