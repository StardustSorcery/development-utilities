import {
  NOOP_LOGGER,
  normalizeLogAttributes,
  type LogAttributes,
  type Logger,
} from '@stardustsorcery/lib-common';
import {
  createContext,
  createElement,
  useContext,
  useMemo,
  type ReactElement,
  type ReactNode,
} from 'react';

export interface LoggerProviderProps {
  readonly logger: Logger;
  readonly children?: ReactNode;
}

const LoggerContext = createContext<Logger>(NOOP_LOGGER);
LoggerContext.displayName = 'LoggerContext';

function defineOwnProperty(
  target: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

function canonicalizeNormalizedValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(item => canonicalizeNormalizedValue(item));
  }
  if (typeof value === 'object' && value !== null) {
    const record = value as Readonly<Record<string, unknown>>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      defineOwnProperty(sorted, key, canonicalizeNormalizedValue(record[key]));
    }
    return sorted;
  }
  return value;
}

function serializeBindingsWithoutError(
  bindings?: LogAttributes,
): string | undefined {
  if (bindings === undefined) {
    return undefined;
  }

  const rawWithoutError: Record<string, unknown> = {};
  let hasEntries = false;
  for (const [key, value] of Object.entries(bindings)) {
    if (key === 'error' || value === undefined) {
      continue;
    }
    defineOwnProperty(rawWithoutError, key, value);
    hasEntries = true;
  }

  if (!hasEntries) {
    return undefined;
  }

  const normalized = normalizeLogAttributes(rawWithoutError);
  const keys = Object.keys(normalized).sort();
  if (keys.length === 0) {
    return undefined;
  }

  const sortedEntries: readonly (readonly [string, unknown])[] = keys.map(
    key => [key, canonicalizeNormalizedValue(normalized[key])] as const,
  );
  return JSON.stringify(sortedEntries);
}

function deserializeBindings(
  bindingsKey: string | undefined,
  hasBoundError: boolean,
  boundError: unknown,
): LogAttributes | undefined {
  const out: Record<string, unknown> = {};
  let hasEntries = false;

  if (bindingsKey !== undefined) {
    const entries = JSON.parse(bindingsKey) as readonly (readonly [
      string,
      unknown,
    ])[];
    for (const [key, value] of entries) {
      defineOwnProperty(out, key, value);
      hasEntries = true;
    }
  }

  if (hasBoundError) {
    defineOwnProperty(out, 'error', boundError);
    hasEntries = true;
  }

  return hasEntries ? out : undefined;
}

/**
 * React Context provider supplying a `@stardustsorcery/lib-common` {@link Logger} to descendant components.
 * Uses `LoggerContext.Provider` explicitly for full React 18 and React 19 runtime compatibility.
 */
export function LoggerProvider({
  logger,
  children,
}: LoggerProviderProps): ReactElement {
  return createElement(LoggerContext.Provider, {value: logger}, children);
}

/**
 * Returns the nearest {@link LoggerProvider}'s {@link Logger} (falling back safely to {@link NOOP_LOGGER}),
 * optionally deriving a memoized child logger with stable structural `bindings` across re-renders.
 */
export function useLogger(bindings?: LogAttributes): Logger {
  const logger = useContext(LoggerContext);
  const hasBoundError = bindings !== undefined && 'error' in bindings;
  const boundError = bindings?.error;
  const bindingsKey = serializeBindingsWithoutError(bindings);

  return useMemo(() => {
    if (bindingsKey === undefined && !hasBoundError) {
      return logger;
    }
    const childBindings = deserializeBindings(
      bindingsKey,
      hasBoundError,
      boundError,
    );
    return childBindings === undefined ? logger : logger.child(childBindings);
  }, [logger, bindingsKey, hasBoundError, boundError]);
}
