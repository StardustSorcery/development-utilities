const FORBIDDEN_URL_PATH_CHAR_PATTERN = /[?#\\\s]/;
const STATIC_URL_PATTERN_TOKEN_REGEX = /[*:{}()]/;

export interface ResolveStaticUrlPathOptions {
  /**
   * Whether root `'/'` must be rejected with a {@link RangeError}.
   *
   * @default true
   */
  readonly disallowRoot?: boolean;
  /**
   * Human-readable label included in thrown {@link RangeError} diagnostics.
   *
   * @default 'URL path'
   */
  readonly label?: string;
}

function hasAsciiControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function stripAsciiControlCharacters(value: string): string {
  let result = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code > 0x1f && code !== 0x7f) {
      result += value[i] ?? '';
    }
  }
  return result;
}

function collapseSlashBoundedPathname(rawPathname: string): string {
  const collapsed = (
    rawPathname.startsWith('/') ? rawPathname : `/${rawPathname}`
  ).replace(/\/+/g, '/');
  const withoutTrailingSlash =
    collapsed.length > 1 && collapsed.endsWith('/')
      ? collapsed.slice(0, -1)
      : collapsed;
  return withoutTrailingSlash === '' ? '/' : withoutTrailingSlash;
}

function formatValidatedPath(trimmed: string, label: string): string {
  if (FORBIDDEN_URL_PATH_CHAR_PATTERN.test(trimmed)) {
    throw new RangeError(
      `Invalid ${label} "${trimmed}": URL path must not contain query ("?"), fragment ("#"), backslash ("\\"), or internal whitespace.`,
    );
  }
  return collapseSlashBoundedPathname(trimmed);
}

/**
 * Normalizes a static URL pathname or route mount path:
 * - collapses duplicate slashes (`//` -> `'/'`), ensures a leading `'/'`, and strips trailing `'/'` (except `'/'`),
 * - falls back to `defaultPath` when `path` is omitted or blank,
 * - throws {@link RangeError} on `?`, `#`, `\`, internal whitespace, or ASCII control characters.
 */
export function normalizeUrlPath(path?: string, defaultPath = '/'): string {
  if (hasAsciiControlCharacter(defaultPath)) {
    throw new RangeError(
      'Invalid defaultPath: URL path must not contain ASCII control characters.',
    );
  }
  if (path !== undefined && hasAsciiControlCharacter(path)) {
    throw new RangeError(
      'Invalid path: URL path must not contain ASCII control characters.',
    );
  }

  const trimmedFallback = defaultPath.trim();
  const normalizedFallback =
    trimmedFallback === ''
      ? '/'
      : formatValidatedPath(trimmedFallback, 'defaultPath');

  const trimmed = path?.trim() ?? '';
  return trimmed === ''
    ? normalizedFallback
    : formatValidatedPath(trimmed, 'path');
}

/**
 * Normalizes and validates a static URL mount path:
 * - normalizes slashes and rejects `?`, `#`, `\`, whitespace, and ASCII control chars via {@link normalizeUrlPath},
 * - rejects root `'/'` by default (`disallowRoot !== false`),
 * - rejects wildcard and route-parameter pattern tokens (`*`, `:`, `{`, `}`, `(`, `)`).
 */
export function resolveStaticUrlPath(
  path?: string,
  defaultPath = '/',
  options?: ResolveStaticUrlPathOptions,
): string {
  const normalized = normalizeUrlPath(path, defaultPath);
  const label = options?.label ?? 'URL path';
  if ((options?.disallowRoot ?? true) && normalized === '/') {
    throw new RangeError(`${label} cannot be mounted at root "/".`);
  }
  if (STATIC_URL_PATTERN_TOKEN_REGEX.test(normalized)) {
    throw new RangeError(
      `${label} "${normalized}" must be a static URL path without wildcard or route parameter tokens.`,
    );
  }
  return normalized;
}

/**
 * Safely extracts and normalizes an origin-relative URL pathname from an untrusted request URL:
 * - strips ASCII control characters, `?query`, and `#fragment`,
 * - collapses duplicate slashes (`//evil.com/x` -> `'/evil.com/x'`), ensures a leading `'/'`,
 *   strips trailing `'/'` (except `'/'`), and defaults empty inputs to `'/'`.
 */
export function extractUrlPathname(rawUrl: string | undefined): string {
  if (typeof rawUrl !== 'string') {
    return '/';
  }

  const cleaned = stripAsciiControlCharacters(rawUrl).trim();
  if (cleaned === '') {
    return '/';
  }

  const queryOrHashIndex = cleaned.search(/[?#]/);
  const pathnamePart = (
    queryOrHashIndex >= 0 ? cleaned.slice(0, queryOrHashIndex) : cleaned
  ).trim();

  return pathnamePart === '' ? '/' : collapseSlashBoundedPathname(pathnamePart);
}
