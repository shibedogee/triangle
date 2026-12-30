import { beforeEach, expect, test, vi } from 'vitest';
import { eventKind, type NativeEvent } from '../../src/native/calls.ts';
import type { Page } from '../../src/runtime/display.ts';

const asked = { open: vi.fn((_endings: string): number | undefined => 1), save: vi.fn((_name: string, _bytes: Uint8Array): number | undefined => 1) };
let page: Page;
let answer: (file: { readonly name: string; readonly bytes: readonly number[] } | null) => void;

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubGlobal('nativeAsk', (what: string) => (what === 'languages' ? 'en' : 0));
  vi.stubGlobal('nativeOpenFile', asked.open);
  vi.stubGlobal('nativeSaveFile', asked.save);
  vi.resetModules();
  const screen = await import('../../src/native/screen.ts');
  page = screen.connectNative({ input: {} } as Parameters<typeof screen.connectNative>[0]).page;
  answer = (file) => {
    vi.stubGlobal('nativeTakeFile', (bytes: Uint8Array) => bytes.set(file?.bytes ?? []));
    const event: NativeEvent = [eventKind.file, 0, file === null ? 0 : 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, file?.name ?? '', file?.bytes.length ?? 0];
    screen.takeEvent(...event);
  };
});

test('the player opens a file in the dialog of the system, and the game gets its name and bytes', async () => {
  const opened = page.openFile(['csv', 'txt']);
  expect(asked.open).toHaveBeenCalledExactlyOnceWith('csv,txt');
  answer({ name: 'level.csv', bytes: [97, 44, 98] });
  expect(await opened).toEqual({ name: 'level.csv', bytes: Uint8Array.of(97, 44, 98) });
  const nothing = page.openFile([]);
  answer(null);
  expect(await nothing).toBeNull();
});

test('a file is saved where the player wants it', async () => {
  const saved = page.saveFile('level.csv', Uint8Array.of(1, 2));
  expect(asked.save).toHaveBeenCalledExactlyOnceWith('level.csv', Uint8Array.of(1, 2));
  answer({ name: '', bytes: [] });
  expect(await saved).toBe(true);
  const stopped = page.saveFile('level.csv', Uint8Array.of(1, 2));
  answer(null);
  expect(await stopped).toBe(false);
});

test('there is one dialog at a time, and none in a runtime that has no dialogs', async () => {
  const first = page.openFile([]);
  expect(await page.saveFile('a', new Uint8Array(0))).toBe(false);
  expect(asked.save).not.toHaveBeenCalled();
  answer({ name: 'a', bytes: [] });
  expect(await first).toMatchObject({ name: 'a' });
  const warn = vi.spyOn(console, 'warn').mockReturnValue();
  asked.open.mockReturnValueOnce(undefined);
  expect(await page.openFile([])).toBeNull();
  vi.stubGlobal('nativeSaveFile', undefined);
  expect(await page.saveFile('a', new Uint8Array(0))).toBe(false);
  expect(warn).toHaveBeenCalledTimes(2);
});
