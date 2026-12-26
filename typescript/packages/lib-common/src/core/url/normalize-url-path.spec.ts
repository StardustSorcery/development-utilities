import {describe, expect, it} from 'vitest';
import {
  extractUrlPathname,
  normalizeUrlPath,
  resolveStaticUrlPath,
} from './normalize-url-path.js';

describe('normalizeUrlPath, resolveStaticUrlPath & extractUrlPathname', () => {
  it.each([
    [undefined, undefined, '/'],
    [undefined, '/trpc', '/trpc'],
    ['', '/livez', '/livez'],
    ['   ', 'readyz/', '/readyz'],
    ['', '   ', '/'],
    ['trpc', '/trpc', '/trpc'],
    ['/api/trpc/', '/trpc', '/api/trpc'],
    ['  health/live///  ', '/livez', '/health/live'],
    ['/', '/trpc', '/'],
    ['///', '/trpc', '/'],
    ['//trpc', '/trpc', '/trpc'],
    ['//api///v1//tasks//', '/', '/api/v1/tasks'],
  ] as const)(
    'normalizeUrlPath(%j, %j) -> %j',
    (input, defaultPath, expected) => {
      expect(normalizeUrlPath(input, defaultPath)).toBe(expected);
    },
  );

  it.each([
    '/trpc?batch=1',
    '/trpc#section',
    '/trpc\\v1',
    '/api /trpc',
    '/trpc\r\n',
    '\n/trpc',
    '/trpc\t',
    '/trpc\u0000',
  ])('normalizeUrlPath rejects invalid path %j with RangeError', badPath => {
    expect(() => normalizeUrlPath(badPath)).toThrow(RangeError);
  });

  it('validates static mount paths via resolveStaticUrlPath', () => {
    expect(resolveStaticUrlPath('  trpc//v1/ ', '/trpc')).toBe('/trpc/v1');
    expect(resolveStaticUrlPath(undefined, '/livez')).toBe('/livez');
    expect(resolveStaticUrlPath('/', '/', {disallowRoot: false})).toBe('/');

    expect(() =>
      resolveStaticUrlPath('/', '/trpc', {label: 'TrpcModule path'}),
    ).toThrow('TrpcModule path cannot be mounted at root "/".');

    for (const patternPath of [
      '/trpc/*',
      '/trpc/:version',
      '/trpc/{id}',
      '/trpc/(v1)',
    ]) {
      expect(() =>
        resolveStaticUrlPath(patternPath, '/trpc', {label: 'TrpcModule path'}),
      ).toThrow(/must be a static URL path/);
    }
  });

  it.each([
    [undefined, '/'],
    ['', '/'],
    ['   ', '/'],
    ['?token=secret#frag', '/'],
    ['/api/tasks?token=secret#section', '/api/tasks'],
    ['/api/tasks/?token=secret', '/api/tasks'],
    ['//evil.com//api///v1/?apiKey=123', '/evil.com/api/v1'],
    ['api/v1/tasks/\r\n?x=1', '/api/v1/tasks'],
    ['/', '/'],
  ] as const)('extractUrlPathname(%j) -> %j', (rawUrl, expected) => {
    expect(extractUrlPathname(rawUrl)).toBe(expected);
  });
});
