function formatSlashBoundedPath(raw: string): string {
  const withLeadingSlash = raw.startsWith('/') ? raw : `/${raw}`;
  const withoutTrailingSlashes =
    withLeadingSlash.length > 1
      ? withLeadingSlash.replace(/\/+$/, '')
      : withLeadingSlash;
  return withoutTrailingSlashes === '' ? '/' : withoutTrailingSlashes;
}

/**
 * URL パス（またはルートマウントパス）を先頭スラッシュ付き・末尾スラッシュなし（ルート `'/'` を除く）に正規化する。
 *
 * `path` が未指定または空白のみの場合は、`defaultPath`（既定 `'/'`）を同じ規則で正規化して返す。
 */
export function normalizeUrlPath(path?: string, defaultPath = '/'): string {
  const trimmed = path?.trim() ?? '';
  if (trimmed === '') {
    const fallback = defaultPath.trim();
    return fallback === '' ? '/' : formatSlashBoundedPath(fallback);
  }
  return formatSlashBoundedPath(trimmed);
}
