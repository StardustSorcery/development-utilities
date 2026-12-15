import {normalizeUrlPath} from '@stardustsorcery/lib-common';

const ROUTE_PATTERN_TOKEN_REGEX = /[*:{}()]/;
const MOUNTED_EXPRESS_PATHS_SYMBOL = Symbol.for(
  '@stardustsorcery/nestjs-lib-appcore/mountedExpressPaths',
);

export interface ResolveStaticMountPathOptions {
  /**
   * Whether mounting at root `'/'` must be rejected with a {@link RangeError}.
   *
   * @default true
   */
  readonly disallowRoot?: boolean;
}

/**
 * Normalizes and validates a static Express route/middleware mount path:
 * - normalizes slashes and rejects `?`, `#`, `\`, whitespace, and control chars via {@link normalizeUrlPath},
 * - rejects root `'/'` by default (`disallowRoot: true`),
 * - rejects Express route pattern / wildcard / parameter tokens (`*`, `:`, `{`, `}`, `(`, `)`).
 */
export function resolveStaticMountPath(
  rawPath: string | undefined,
  defaultPath: string,
  optionLabel: string,
  options?: ResolveStaticMountPathOptions,
): string {
  const normalized = normalizeUrlPath(rawPath, defaultPath);
  if ((options?.disallowRoot ?? true) && normalized === '/') {
    throw new RangeError(`${optionLabel} cannot be mounted at root "/".`);
  }
  if (ROUTE_PATTERN_TOKEN_REGEX.test(normalized)) {
    throw new RangeError(
      `${optionLabel} "${normalized}" must be a static URL path without wildcard or route parameter tokens.`,
    );
  }
  return normalized;
}

/**
 * Atomically claims one or more static mount paths on an Express application instance,
 * throwing if any path was already claimed by the same or another module (e.g. `HealthModule` vs `TrpcModule`).
 */
export function claimExpressMountPaths(
  expressApp: object,
  paths: readonly string[],
  ownerLabel: string,
): void {
  const host = expressApp as Record<symbol, unknown>;
  let mounted = host[MOUNTED_EXPRESS_PATHS_SYMBOL] as
    Map<string, string> | undefined;
  if (!mounted) {
    mounted = new Map<string, string>();
    Object.defineProperty(host, MOUNTED_EXPRESS_PATHS_SYMBOL, {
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
