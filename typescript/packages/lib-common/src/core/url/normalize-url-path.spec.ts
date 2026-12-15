import {describe, expect, it} from 'vitest';
import {extractUrlPathname, normalizeUrlPath} from './normalize-url-path.js';

describe('normalizeUrlPath & extractUrlPathname', () => {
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
