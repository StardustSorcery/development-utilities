import {normalizeUrlPath} from './normalize-url-path.js';

describe('normalizeUrlPath', () => {
  it('returns normalized defaultPath when path is undefined or blank', () => {
    expect(normalizeUrlPath()).toBe('/');
    expect(normalizeUrlPath(undefined, '/trpc')).toBe('/trpc');
    expect(normalizeUrlPath('', '/livez')).toBe('/livez');
    expect(normalizeUrlPath('   ', 'readyz/')).toBe('/readyz');
    expect(normalizeUrlPath('', '   ')).toBe('/');
  });

  it('ensures a leading slash and strips trailing slashes except for root "/"', () => {
    expect(normalizeUrlPath('trpc', '/trpc')).toBe('/trpc');
    expect(normalizeUrlPath('/api/trpc/', '/trpc')).toBe('/api/trpc');
    expect(normalizeUrlPath('  health/live///  ', '/livez')).toBe(
      '/health/live',
    );
    expect(normalizeUrlPath('/', '/trpc')).toBe('/');
    expect(normalizeUrlPath('///', '/trpc')).toBe('/');
  });
});
