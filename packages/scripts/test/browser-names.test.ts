import * as esbuild from 'esbuild';
import { expect, test, vi } from 'vitest';
import { buildScripts, ONLY_IN_BROWSERS } from '../src/index.ts';

const warningsFor = async (files: Record<string, string>, forNative = true) => {
  const { warnings } = await buildScripts({ esbuild, scripts: Object.keys(files), read: async (path) => files[path] ?? null, incline: './incline.js', forNative });
  return warnings.map(({ path, line, column, message }) => [path, line, column, /^\S+/.exec(message)![0]]);
};

test('a script that uses what only browsers have is told of at its place, in each language', async () => {
  const files = {
    'a.ts': `/** Asks the document. */
export default class A extends Node2D {
  file: File | null = null;
  override onReady() {
    const text = 'the document';
    document.title = text;
    document.title = 'again';
  }
}`,
    'b.js': `export default class B extends Node2D {
  onReady() { window.localStorage.setItem('a', '1'); globalThis.alert('b'); }
}`,
    'c.coffee': `#** Uses the navigator.
export default class C extends Node2D
  onReady: ->
    # Not the navigator here.
    @name = navigator.language`,
  };
  expect(await warningsFor(files)).toEqual([['a.ts', 6, 5, '“document”'], ['b.js', 2, 22, '“localStorage”'], ['b.js', 2, 65, '“alert”'], ['c.coffee', 5, 13, '“navigator”']]);
  expect(await warningsFor(files, false)).toEqual([]);
});

test('names of the script itself, fields and types are no names of the browser', async () => {
  expect(await warningsFor({
    'a.ts': `import { history } from './b.ts';
export default class A extends Node2D {
  screen = 1;
  onReady() {
    const document = this.name;
    this.name = document + history + this.screen + { alert: 1 }.alert;
  }
  open(event: Event, prompt: string) { return prompt; }
}`,
    'b.ts': 'export const history = 2;',
  })).toEqual([]);
});

test('nothing is said about a name that the script asks for first', async () => {
  expect(await warningsFor({
    'a.ts': `export const hasPage = typeof document !== 'undefined';
export const title = () => document.title;`,
    'b.ts': 'export const wide = window.innerWidth ?? 100;',
    'c.ts': 'export const say = () => { if (window.alert) window.alert("c"); };',
    'd.ts': 'export const store = () => window.localStorage?.getItem("a");',
  })).toEqual([]);
});

test('the message says what works everywhere, where there is something', async () => {
  const { warnings } = await buildScripts({ esbuild, scripts: ['a.js'], read: async () => 'localStorage.clear(); document.close();', incline: './incline.js', forNative: true });
  expect(warnings.map(({ message }) => message)).toEqual([
    '“localStorage” is only there in browsers, and native games run without one. Settings and Save work in both',
    '“document” is only there in browsers, and native games run without one. For files, Device.openFile and Device.saveFile work in both',
  ]);
});

test('no name in the list is there in native games', async () => {
  vi.stubGlobal('nativeAsk', () => 0);
  vi.stubGlobal('nativeNow', () => 0);
  vi.stubGlobal('nativeSoundTime', () => 0);
  const [{ installGlobals }, { installSound }] = await Promise.all([import('../../engine/src/native/globals.ts'), import('../../engine/src/native/sound.ts')]);
  const assign = vi.spyOn(Object, 'assign').mockImplementation((target: object) => target);
  installGlobals();
  installSound(async () => { throw new Error('No sound here'); });
  const given = assign.mock.calls.flatMap(([, values]) => Object.keys(values as object));
  assign.mockRestore();
  vi.unstubAllGlobals();
  expect(given).toEqual(expect.arrayContaining(['matchMedia', 'location', 'setTimeout', 'GainNode']));
  // Those two do nothing there, since there is no page that has events.
  expect(given.filter((name) => Object.hasOwn(ONLY_IN_BROWSERS, name))).toEqual(['addEventListener', 'removeEventListener']);
});
