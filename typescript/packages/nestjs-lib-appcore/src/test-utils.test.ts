import {vi} from 'vitest';

export const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function captureConsoleLog(): {
  readonly lines: string[];
  clear(): void;
  restore(): void;
} {
  const lines: string[] = [];
  const spy = vi
    .spyOn(console, 'log')
    .mockImplementation((...args: unknown[]) => {
      lines.push(args.map(arg => String(arg)).join(' '));
    });
  return {
    lines,
    clear: () => {
      lines.length = 0;
    },
    restore: () => {
      spy.mockRestore();
    },
  };
}
