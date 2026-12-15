/**
 * Validator-agnostic field or payload validation failure item.
 *
 * Strips validator-specific internal AST codes so REST (RFC 9457 `errors`) and tRPC
 * (`data.errors`) share an identical, stable wire representation.
 */
export interface ValidationIssue {
  /**
   * Dot-separated field path (e.g. `"patch.title"`, `"items.0.name"`).
   * Omitted only for root-level issues where the path segment array is empty.
   */
  readonly path?: string;
  /** Human-readable validation failure description. */
  readonly message: string;
}

/**
 * Path segment compatible with Standard Schema v1 (`PropertyKey | { key: PropertyKey }`) and Zod.
 */
export type ValidationPathSegment =
  | PropertyKey
  | {
      readonly key: PropertyKey;
    };

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function unwrapPathSegment(segment: ValidationPathSegment): string {
  if (typeof segment === 'object') {
    return String(segment.key);
  }
  return String(segment);
}

/**
 * Formats an array of validation path segments into a dot-separated path string.
 *
 * Returns `undefined` only when `segments.length === 0` (root-level issue), preserving
 * empty-string object keys (`[""]` -> `""`).
 */
export function formatValidationPath(
  segments: readonly ValidationPathSegment[],
): string | undefined {
  if (segments.length === 0) {
    return undefined;
  }
  return segments.map(segment => unwrapPathSegment(segment)).join('.');
}

function isValidPathSegment(value: unknown): value is ValidationPathSegment {
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'symbol'
  ) {
    return true;
  }
  if (isObjectRecord(value) && 'key' in value) {
    const key = value.key;
    return (
      typeof key === 'string' ||
      typeof key === 'number' ||
      typeof key === 'symbol'
    );
  }
  return false;
}

/**
 * Freezes and normalizes an array of {@link ValidationIssue} items.
 */
export function freezeValidationIssues(
  issues: readonly ValidationIssue[],
): readonly ValidationIssue[] {
  return Object.freeze(
    issues.map(issue =>
      Object.freeze(
        issue.path !== undefined
          ? {path: issue.path, message: issue.message}
          : {message: issue.message},
      ),
    ),
  );
}

/**
 * Extracts structured {@link ValidationIssue} items from any error carrying an `issues` array
 * compatible with `BaseError`, Standard Schema v1 (`StandardSchemaV1Error`), or Zod (`ZodError`),
 * without requiring a runtime dependency on any validation library.
 */
export function extractValidationIssues(
  error: unknown,
): readonly ValidationIssue[] | undefined {
  if (!isObjectRecord(error) || !('issues' in error)) {
    return undefined;
  }

  const rawIssues = error.issues;
  if (!Array.isArray(rawIssues)) {
    return undefined;
  }

  const normalized: ValidationIssue[] = [];

  for (const rawIssue of rawIssues) {
    if (!isObjectRecord(rawIssue) || typeof rawIssue.message !== 'string') {
      return undefined;
    }

    const rawPath = rawIssue.path;
    if (rawPath === undefined) {
      normalized.push(Object.freeze({message: rawIssue.message}));
      continue;
    }

    if (typeof rawPath === 'string') {
      normalized.push(
        Object.freeze({path: rawPath, message: rawIssue.message}),
      );
      continue;
    }

    if (
      Array.isArray(rawPath) &&
      rawPath.every(seg => isValidPathSegment(seg))
    ) {
      const formattedPath = formatValidationPath(rawPath);
      normalized.push(
        Object.freeze(
          formattedPath !== undefined
            ? {path: formattedPath, message: rawIssue.message}
            : {message: rawIssue.message},
        ),
      );
      continue;
    }

    return undefined;
  }

  return Object.freeze(normalized);
}
