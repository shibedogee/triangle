import { beforeEach, expect, test, vi } from 'vitest';

const has = { touch: 0, reducedMotion: 0, width: 800, height: 600 };
let page: typeof import('../../src/native/page.ts');

beforeEach(async () => {
  Object.assign(has, { touch: 0, reducedMotion: 0 });
  vi.stubGlobal('nativeAsk', (what: keyof typeof has) => has[what]);
  vi.resetModules();
  page = await import('../../src/native/page.ts');
});
const matches = (query: string): boolean => page.matchMedia(query).matches;

test('scripts can ask for the pointer and the wishes of the player as in a browser', () => {
  expect([matches('(pointer: coarse)'), matches('(pointer: fine)'), matches('(hover: hover)'), matches('(any-hover: none)'), matches('(hover)')]).toEqual([false, true, true, false, true]);
  expect([matches('(prefers-reduced-motion: reduce)'), matches('(prefers-reduced-motion: no-preference)'), matches('(prefers-reduced-motion)')]).toEqual([false, true, false]);
  Object.assign(has, { touch: 1, reducedMotion: 1 });
  expect([matches('(pointer: coarse)'), matches('(hover: none)'), matches('(hover)'), matches('(prefers-reduced-motion)')]).toEqual([true, true, false, true]);
});

test('queries can have several parts, and what nobody knows here doesn’t match', () => {
  expect(matches('(orientation: landscape) and (min-width: 800px)')).toBe(true);
  expect(matches('(orientation: landscape) and (min-width: 801px)')).toBe(false);
  expect(matches('(max-width: 10px), screen and (max-height:600px)')).toBe(true);
  expect(matches('not (pointer: coarse)')).toBe(true);
  expect(matches('only screen')).toBe(true);
  expect(matches('print')).toBe(false);
  for (const query of ['(prefers-color-scheme: dark)', '(pointer: coarse', '(min-width: 20em)', '', 'not (anything: else)']) expect(matches(query), query).toBe(query === '');
});

test('a query tells when the window makes a difference to it', () => {
  const query = page.matchMedia('(orientation: portrait)');
  const heard: boolean[] = [];
  const listen = ({ matches }: { readonly matches: boolean }): void => void heard.push(matches);
  query.addEventListener('change', listen);
  query.onchange = listen;
  page.nativeWindow.width = 700;
  page.windowChanged();
  expect(heard).toEqual([]);
  page.nativeWindow.width = 500;
  page.windowChanged();
  expect(heard).toEqual([true, true]);
  query.removeEventListener('change', listen);
  query.onchange = null;
  page.nativeWindow.width = 700;
  page.windowChanged();
  expect(heard).toHaveLength(2);
});

test('the address of a native game has nothing after its path', () => {
  const { nativeLocation: address } = page;
  expect([address.search, address.hash, address.pathname, `${address}`]).toEqual(['', '', '/', address.href]);
  expect(new page.NativeSearchParams(address.search).get('mode')).toBeNull();
});

test('the parts of a query in an address are read and written as in browsers', () => {
  for (const text of ['', '?a=1&b=two+words&a=%C3%A4&c', 'x=1=2&&=y&%zz=%', '?a=%F0%9F%91%8B']) {
    const [ours, theirs] = [new page.NativeSearchParams(text), new URLSearchParams(text)];
    expect([...ours], text).toEqual([...theirs]);
    expect(`${ours}`, text).toBe(`${theirs}`);
    for (const each of [ours, theirs]) {
      each.append('new', 'ö & ü*~!');
      each.set('a', 'other');
      each.delete('c');
    }
    expect(`${ours}`, text).toBe(`${theirs}`);
    expect([ours.get('a'), ours.getAll('new'), ours.has('c'), ours.size, [...ours.keys()]], text).toEqual([theirs.get('a'), theirs.getAll('new'), theirs.has('c'), theirs.size, [...theirs.keys()]]);
  }
  expect(`${new page.NativeSearchParams({ a: '1', b: 'c d' })}`).toBe('a=1&b=c+d');
  expect(`${new page.NativeSearchParams([['a', '1'], ['a', '2']])}`).toBe('a=1&a=2');
});
