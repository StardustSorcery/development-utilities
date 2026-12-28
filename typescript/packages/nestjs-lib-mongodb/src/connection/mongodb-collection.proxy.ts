import type {ClientSession, Collection, Document} from 'mongodb';
import {isPlainOptionsObject} from '../internal/schemas.js';

const TWO_ARG_SESSION_METHODS = new Set<PropertyKey>([
  'insertOne',
  'insertMany',
  'deleteOne',
  'deleteMany',
  'bulkWrite',
  'findOne',
  'find',
  'aggregate',
  'countDocuments',
  'findOneAndDelete',
]);

const THREE_ARG_SESSION_METHODS = new Set<PropertyKey>([
  'updateOne',
  'updateMany',
  'replaceOne',
  'findOneAndUpdate',
  'findOneAndReplace',
]);

function injectSessionAtOptionsIndex(
  args: readonly unknown[],
  optionsIndex: number,
  session: ClientSession,
  defaultArg1WhenUndefined = false,
): readonly unknown[] {
  const optionsArg = args[optionsIndex];

  // Never overwrite an explicit `session`, and never corrupt non-plain objects (such as Arrays).
  if (optionsArg !== undefined) {
    if (!isPlainOptionsObject(optionsArg) || optionsArg.session !== undefined) {
      return args;
    }
    if (optionsIndex === 1) {
      return [args[0], {...optionsArg, session}, ...args.slice(2)];
    }
    return [
      args[0],
      defaultArg1WhenUndefined ? (args[1] ?? {}) : args[1],
      {...optionsArg, session},
      ...args.slice(3),
    ];
  }

  if (optionsIndex === 1) {
    return [args[0], {session}, ...args.slice(2)];
  }
  return [
    args[0],
    defaultArg1WhenUndefined ? (args[1] ?? {}) : args[1],
    {session},
    ...args.slice(3),
  ];
}

/**
 * Wraps a raw MongoDB `Collection<TSchema>` in a transparent `Proxy` that automatically injects
 * the active ambient `ClientSession` (from `@Transactional()` / `AsyncLocalStorage`) into
 * session-capable CRUD and query methods whenever `resolveSession()` is defined and the caller
 * did not already pass `options?.session`.
 *
 * Non-plain objects (including aggregation-pipeline update `Array`s such as `[{ $set: { x: 1 } }]`)
 * are never spread or mutated, and non-session methods (`estimatedDocumentCount`, `indexes`,
 * `indexExists`) pass through untouched with `this` bound to `rawCollection`.
 */
export function createSessionAwareCollectionProxy<
  TSchema extends Document = Document,
>(
  rawCollection: Collection<TSchema>,
  resolveSession: () => ClientSession | undefined,
): Collection<TSchema> {
  const methodCache = new Map<PropertyKey, (...args: unknown[]) => unknown>();

  return new Proxy(rawCollection, {
    get(target, prop): unknown {
      const value: unknown = Reflect.get(target, prop, target);
      if (typeof value !== 'function') {
        return value;
      }

      const cached = methodCache.get(prop);
      if (cached !== undefined) {
        return cached;
      }

      let wrapped: (...args: unknown[]) => unknown;

      if (TWO_ARG_SESSION_METHODS.has(prop)) {
        wrapped = (...args: unknown[]): unknown => {
          const session = resolveSession();
          if (session === undefined) {
            return Reflect.apply(value, target, args);
          }
          return Reflect.apply(
            value,
            target,
            injectSessionAtOptionsIndex(args, 1, session),
          );
        };
      } else if (THREE_ARG_SESSION_METHODS.has(prop)) {
        wrapped = (...args: unknown[]): unknown => {
          const session = resolveSession();
          if (session === undefined) {
            return Reflect.apply(value, target, args);
          }
          return Reflect.apply(
            value,
            target,
            injectSessionAtOptionsIndex(args, 2, session),
          );
        };
      } else if (prop === 'distinct') {
        wrapped = (...args: unknown[]): unknown => {
          const session = resolveSession();
          if (session === undefined) {
            return Reflect.apply(value, target, args);
          }
          return Reflect.apply(
            value,
            target,
            injectSessionAtOptionsIndex(args, 2, session, true),
          );
        };
      } else {
        wrapped = (...args: unknown[]): unknown =>
          Reflect.apply(value, target, args);
      }

      methodCache.set(prop, wrapped);
      return wrapped;
    },
    set(target, prop, newValue): boolean {
      return Reflect.set(target, prop, newValue, target);
    },
  });
}
