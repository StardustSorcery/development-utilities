export const EXPRESS_MOUNTS_SYMBOL = Symbol.for(
  '@stardustsorcery/nestjs-express-mounts',
);

export function claimExpressMountPaths(
  expressApp: object,
  paths: readonly string[],
  ownerLabel: string,
): void {
  const host = expressApp as Record<symbol, unknown>;
  let mounted = host[EXPRESS_MOUNTS_SYMBOL] as Map<string, string> | undefined;
  if (!mounted) {
    mounted = new Map<string, string>();
    Object.defineProperty(host, EXPRESS_MOUNTS_SYMBOL, {
      value: mounted,
      enumerable: false,
      configurable: true,
    });
  }

  for (const candidate of paths) {
    const existingOwner = mounted.get(candidate);
    if (existingOwner !== undefined) {
      const detail =
        existingOwner === ownerLabel
          ? `is already mounted by ${ownerLabel}`
          : `conflicts with a route already mounted by ${existingOwner}`;
      throw new Error(
        `${ownerLabel} path "${candidate}" ${detail} on this Express instance.`,
      );
    }
  }

  for (const candidate of paths) {
    mounted.set(candidate, ownerLabel);
  }
}

export function getClaimedExpressMountPaths(
  expressApp: unknown,
): Iterable<string> {
  if (
    (typeof expressApp !== 'object' && typeof expressApp !== 'function') ||
    expressApp === null
  ) {
    return [];
  }
  const host = expressApp as Record<symbol, unknown>;
  const mounted = host[EXPRESS_MOUNTS_SYMBOL];
  return mounted instanceof Map ? (mounted.keys() as Iterable<string>) : [];
}
