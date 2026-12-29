import * as esbuild from 'esbuild';
import * as incline from 'incline';
import { describe, expect, test } from 'vitest';
import { exposedOptions } from '../../engine/src/runtime/expose.ts';
import { startTestGame } from '../../engine/test/runtime/fakes.ts';
import { buildScripts, type BuildOptions, INCLINE_NAMES, ScriptBuildError } from '../src/index.ts';

type Module = { default: new () => incline.Node2D & Record<string, unknown> };

const build = (files: Record<string, string>, options: Partial<BuildOptions> = {}) =>
  buildScripts({
    esbuild,
    scripts: Object.keys(files).filter((path) => path.startsWith('scripts/')),
    read: async (path) => files[path] ?? null,
    incline: './incline.js',
    ...options,
  });

/** Runs the result. The import of Incline can't be looked up from the address of the code. */
async function load(files: Record<string, string>, options: Partial<BuildOptions> = {}) {
  Object.assign(globalThis, { incline });
  const { code } = await build(files, options);
  const names = Object.keys(incline).join(', ');
  const stand = `data:text/javascript,export const { ${names} } = globalThis.incline`;
  const runnable = code.replaceAll('"./incline.js"', JSON.stringify(stand));
  const url = `data:text/javascript;base64,${Buffer.from(runnable).toString('base64')}`;
  return (await import(/* @vite-ignore */ url)) as { loadScript: (path: string) => Promise<Module> };
}

const languages = {
  'scripts/door.ts': `
    import { expose, Node2D } from 'incline';
    import type { Missing } from './nowhere';
    interface Options { speed: number }
    export default class Door extends Node2D {
      @expose({ min: 1, max: 9 }) speed: number = 2;
      #open = false;
      declare later: Options;
      toggle(): boolean { return (this.#open = !this.#open); }
    }`,
  'scripts/lamp.js': `
    import { expose, Node2D } from 'incline';
    export default class Lamp extends Node2D {
      static exposed = { glow: { max: 1 } };
      @expose color = 'red';
      glow = 0.5;
    }`,
  'scripts/bell.coffee': `
import { Node2D } from 'incline'
import Door from './door'
import { ring } from '../lib/sound.js'

export default class Bell extends Door
  @exposed: loudness: { min: 0, max: 10 }
  loudness: 3
  onReady: -> @heard = ring @loudness
`,
  'lib/sound.js': `import notes from './notes.json'; export const ring = (loudness) => notes.first.repeat(loudness);`,
  'lib/notes.json': '{ "first": "ding " }',
};

test.each([{}, { minify: true, sourceMap: 'inline' as const }])('the three languages work together, with %o', async (options) => {
  const { loadScript } = await load(languages, options);
  const [Door, Lamp, Bell] = await Promise.all(
    ['scripts/door.ts', 'scripts/lamp.js', 'scripts/bell.coffee'].map(async (path) => (await loadScript(path)).default),
  ) as [Module['default'], Module['default'], Module['default']];
  expect([Door.name, Lamp.name, Bell.name]).toEqual(['Door', 'Lamp', 'Bell']);
  expect([...exposedOptions(Door)]).toEqual([['speed', { min: 1, max: 9 }]]);
  expect([...exposedOptions(Lamp).keys()].sort()).toEqual(['color', 'glow']);
  expect([...exposedOptions(Bell)]).toEqual([['speed', { min: 1, max: 9 }], ['loudness', { min: 0, max: 10 }]]);

  const door = new Door() as unknown as incline.Node2D & { toggle(): boolean };
  expect([door.toggle(), door.toggle(), 'later' in door]).toEqual([true, false, false]);
  const bell = new Bell();
  expect(bell).toBeInstanceOf(Door);
  bell.onReady();
  expect(bell).toMatchObject({ loudness: 3, speed: 2, heard: 'ding ding ding ' });
  await expect(loadScript('scripts/none.ts')).rejects.toThrow('built without the script');
});

test('a script that fails does so when it is loaded, and leaves the others alone', async () => {
  const { loadScript } = await load({
    'scripts/bad.js': 'throw new Error("broken")',
    'scripts/good.js': 'import { Node2D } from "incline"; export default class Good extends Node2D {}',
  });
  await expect(loadScript('scripts/bad.js')).rejects.toThrow('broken');
  expect((await loadScript('scripts/good.js')).default.name).toBe('Good');
});

test('the files that are in it are listed, and the map leads to the original scripts', async () => {
  const { files, map, code } = await build(languages, { sourceMap: 'separate' });
  expect([...files].sort()).toEqual(Object.keys(languages).sort());
  const { sources, sourcesContent } = JSON.parse(map!) as { sources: string[]; sourcesContent: string[] };
  const bell = sources.findIndex((source) => source.endsWith('bell.coffee'));
  expect(sourcesContent[bell]).toBe(languages['scripts/bell.coffee']);
  expect(code).toContain('sourceMappingURL=scripts.js.map');
});

test.each([
  ['a.ts', 'let x = ;', 'scripts/a.ts:1:9: Unexpected ";"\n    let x = ;'],
  ['a.coffee', 'x = 1\nif x then (', 'scripts/a.coffee:2:11: missing )\n    if x then ('],
  ['a.coffee', '# text\n\nx = 1\ny = <-/>', 'scripts/a.coffee:4:5: This is read as an HTML tag (JSX), which scripts can\'t have. For "less than", put a space after the <\n    y = <-/>'],
  ['a.coffee', '# text\n\nx = y <b> 1', 'scripts/a.coffee:3:7: This is read as an HTML tag'],
  ['a.coffee', '# text\n\nx = 1\nbreak if x', 'scripts/a.coffee:4:1: "break" can only be in a loop'],
  ['a.coffee', '# text\n\nx = 1\ny = `a b`', 'scripts/a.coffee:4:5: Expected ";" but found "b"\n    y = `a b`'],
  ['a.js', 'let x = <b/>;', 'scripts/a.js:1:9: Scripts can\'t have HTML tags (JSX)'],
  ['a.js', 'import "./b"', 'scripts/a.js:1:8: There is no file scripts/b in the project'],
  ['a.js', 'import "../../b"', 'There is no file ../../b in the project'],
  ['a.js', 'import "lodash"', 'Scripts can import "incline", files of the project such as'],
  ['a.js', 'import "../lib/notes.txt"', 'Scripts can only import scripts and .json files. Load lib/notes.txt'],
])('a mistake in %s is found: %s', async (name, source, message) => {
  const files = { [`scripts/${name}`]: source, 'lib/notes.txt': '' };
  const error = await build(files).then(() => null, (failure: unknown) => failure as ScriptBuildError);
  expect(error).toBeInstanceOf(ScriptBuildError);
  expect(error!.message).toContain(message);
});

test('all mistakes are told at once', async () => {
  const error = await build({ 'scripts/a.ts': 'let x = ;', 'scripts/b.coffee': 'x = (' }).catch((failure: unknown) => failure);
  expect((error as ScriptBuildError).problems.map(({ path }) => path).sort()).toEqual(['scripts/a.ts', 'scripts/b.coffee']);
});

const boxes = {
  'scripts/box.ts': `
    import { Node2D } from 'incline';
    export default class Box extends Node2D {
      items: string[] = [];
      sizes = { small: [1], names: new Set(['a']) };
      visible = false;
      z = 4;
      turned = 0;
      onUpdate = (dt: number) => { this.turned += dt; };
    }`,
  'scripts/box.js': `
    import { Node2D } from 'incline';
    export default class Box extends Node2D {
      items = [];
      sizes = { small: [1], names: new Set(['a']) };
      visible = false;
      z = 4;
      turned = 0;
      onUpdate(dt) { this.turned += dt; }
    }`,
  'scripts/box.coffee': `
import { Node2D } from 'incline'
export default class Box extends Node2D
  items: []
  sizes: { small: [1], names: new Set ['a'] }
  visible: false
  z: 4
  turned: 0
  onUpdate: (dt) -> @turned += dt
`,
};

test.each(Object.keys(boxes))('fields in the class body of %s are the node\'s own', async (file) => {
  const { loadScript } = await load(boxes);
  const script = { file };
  const { game } = await startTestGame({
    scripts: { [file]: (await loadScript(file)).default },
    nodes: [{ name: 'A', script }, { name: 'B', script, visible: true, z: 1 }],
  });
  type Box = incline.Node2D & { items: string[]; sizes: { small: number[]; names: Set<string> }; turned: number };
  const [a, b] = ['A', 'B'].map((name) => game.scene.find(name) as Box) as [Box, Box];
  a.items.push('hat');
  a.sizes.small.push(2);
  a.sizes.names.add('b');
  expect([b.items, b.sizes]).toEqual([[], { small: [1], names: new Set(['a']) }]);
  expect([a.visible, a.z, b.visible, b.z, Object.hasOwn(a, 'visible')]).toEqual([false, 4, true, 1, false]);
  game.advance(0.05);
  expect(a.turned).toBeCloseTo(0.05);
  game.destroy();
});

test('a field can\'t take the place of a part or of the position', async () => {
  const start = async (field: string) => {
    const { loadScript } = await load({
      'scripts/a.js': `import { Node2D } from 'incline'; export default class A extends Node2D { ${field} }`,
    });
    const scripts = { 'scripts/a.js': (await loadScript('scripts/a.js')).default };
    return startTestGame({ scripts, nodes: [{ name: 'A', script: { file: 'scripts/a.js' } }] });
  };
  await expect(start('body = 3')).rejects.toThrow('"body" can\'t be a field of a script, because every node has it');
  await expect(start('position = [1, 2]')).rejects.toThrow('in onReady with this.position.set(x, y)');
});

test('a part can\'t be a field in CoffeeScript either, which says so when the script is loaded', async () => {
  const { loadScript } = await load({
    'scripts/a.coffee': "import { Node2D } from 'incline'\nexport default class A extends Node2D\n  body: 3",
  });
  const start = startTestGame({
    options: { loadScript },
    nodes: [{ name: 'A', script: { file: 'scripts/a.coffee' } }],
  });
  await expect(start).rejects.toThrow('such as "sprite" or "scene", can\'t be a field in the class body');
});

const volumes = {
  'scripts/volume.ts': `
    import { expose, Label, Slider } from 'incline';
    export default class Volume extends Slider {
      @expose label = 'Words';
      max = 10;
      background = null;
      override onChange() { this.scene.find<Label>(this.label)!.text = \`\${this.value} of \${this.max}\`; }
    }`,
  'scripts/volume.js': `
    import { Slider } from 'incline';
    export default class Volume extends Slider {
      static exposed = ['label'];
      label = 'Words';
      max = 10;
      background = null;
      onChange() { this.scene.find(this.label).text = \`\${this.value} of \${this.max}\`; }
    }`,
  'scripts/volume.coffee': `
import { Slider } from 'incline'
export default class Volume extends Slider
  @exposed: ['label']
  label: 'Words'
  max: 10
  background: null
  onChange: -> @scene.find(@label).text = "#{@value} of #{@max}"
`,
};

test.each(Object.keys(volumes))('%s extends an element of the user interface', async (file) => {
  const { loadScript } = await load(volumes);
  const slider = { type: 'Slider', width: 100, height: 20, script: { file, props: { label: 'Count' } } } as const;
  const { game, canvas } = await startTestGame({
    options: { loadScript },
    nodes: [{ name: 'A', ...slider }, { name: 'B', ...slider, y: 50, max: 4 }, { name: 'Count', type: 'Label', y: 90 }],
  });
  const [a, b] = ['A', 'B'].map((name) => game.scene.find<incline.Slider>(name)!) as [incline.Slider, incline.Slider];
  expect(a).toBeInstanceOf(incline.Slider);
  // The scene comes before the class, and each node has its own.
  expect([a.max, a.background, Object.hasOwn(a, 'max'), b.max]).toEqual([10, null, false, 4]);
  game.advance(0.05);
  canvas.pointer('down', 99, 10, 1);
  game.advance(0.05);
  canvas.pointer('up', 99, 10, 0);
  game.advance(0.05);
  expect(a.value).toBeGreaterThan(8);
  expect(game.scene.find<incline.Label>('Count')!.text).toBe(`${a.value} of 10`);
  game.destroy();
});

describe('the names of Incline are there without an import', () => {
  test('in all three languages', async () => {
    const { loadScript } = await load({
      'scripts/door.ts': 'export default class Door extends Node2D { @expose({ min: 1 }) speed: number = Calc.clamp(7, 0, 2); other: Label | null = null; }',
      'scripts/lamp.js': "import Door from './door'; export default class Lamp extends Door { static exposed = ['glow']; glow = Calc.lerp(0, 4, 0.5); }",
      'scripts/bell.coffee': "import Lamp from './lamp'\nexport default class Bell extends Lamp\n  size: Calc.clamp 9, 0, 3\n  isNode: -> this instanceof Node2D",
    });
    const Bell = (await loadScript('scripts/bell.coffee')).default;
    expect([...exposedOptions(Bell).keys()]).toEqual(['speed', 'glow']);
    const bell = new Bell() as unknown as incline.Node2D & { speed: number; glow: number; size: number; isNode(): boolean };
    expect([bell.speed, bell.glow, bell.size, bell.isNode()]).toEqual([2, 2, 3, true]);
  });

  test('and those of the script win, as do those that it imports', async () => {
    const { loadScript } = await load({
      'scripts/own.js': "import { Calc, Random as Chance } from 'incline'; import { Audio } from './audio.js'; class Label {} export default { Label, Audio, calc: Calc.lerp(0, 4, 0.5), chance: typeof Chance.range, inside: ((Input) => Input)(5), nowhere: typeof Navigation };",
      'scripts/audio.js': "export const Audio = 'mine';",
      'scripts/own.coffee': "Audio = 'mine'\nread = -> Time = 3\nexport default { Audio, time: read(), calc: Calc.lerp 0, 4, 0.5 }",
    });
    const js = (await loadScript('scripts/own.js')).default as unknown as Record<string, unknown>;
    expect(js).toMatchObject({ Audio: 'mine', calc: 2, chance: 'function', inside: 5, nowhere: 'object' });
    expect(js.Label).not.toBe(incline.Label);
    expect((await loadScript('scripts/own.coffee')).default).toEqual({ Audio: 'mine', time: 3, calc: 2 });
  });

  test('and leave the names of the browser where they are asked for by "window" or "globalThis"', async () => {
    Object.assign(globalThis, { Audio: 'the browser’s' });
    const { loadScript } = await load({ 'scripts/a.js': 'export default (own) => [globalThis.Audio, Audio === own];' });
    const script = (await loadScript('scripts/a.js')).default as unknown as (own: unknown) => unknown;
    expect(script(incline.Audio)).toEqual(['the browser’s', true]);
  });

  test('when the engine is given as code, too', async () => {
    Object.assign(globalThis, { incline });
    const code = Object.keys(incline).map((name) => `export const ${name} = globalThis.incline.${name};`).join('\n');
    const { loadScript } = await load({ 'scripts/a.js': 'export default Vec2;' }, { incline: { code } });
    expect((await loadScript('scripts/a.js')).default).toBe(incline.Vec2);
  });

  test('and all of them are known', () => expect([...INCLINE_NAMES].sort()).toEqual(Object.keys(incline).sort()));

  test('and are no files of the project', async () => {
    const { files } = await build({ 'scripts/a.js': 'export default Random;' });
    expect(files).toEqual(['scripts/a.js']);
  });
});

describe('importing Incline anyway', () => {
  const MESSAGE = 'Engine classes are already imported, so this is ignored.';

  test('is told once for each script, and is neither an error nor a warning', async () => {
    const { ignored, warnings } = await build({
      'scripts/a.ts': "// A door\nimport { Node2D } from 'incline';\nimport type { Label } from 'incline';\nexport default class A extends Node2D { label: Label; }",
      'scripts/b.coffee': "x = 1\n\nimport { Node2D } from 'incline'\nexport default class B extends Node2D",
      'scripts/c.js': 'export default class C extends Node2D {}',
    });
    expect(ignored).toEqual([
      { path: 'scripts/a.ts', line: 2, column: 1, message: MESSAGE, text: "import { Node2D } from 'incline';" },
      { path: 'scripts/b.coffee', line: 3, column: 1, message: MESSAGE, text: "import { Node2D } from 'incline'" },
    ]);
    expect(warnings).toEqual([]);
  });

  test.each([
    ['a.js', "import {\n  Node2D, // is what it extends\n  Random,\n} from \"incline\"; export default Random;", ['scripts/a.js:1:1']],
    ['a.js', "import 'incline'; export default 1;", ['scripts/a.js:1:1']],
    ['a.ts', "import { type Label } from 'incline'; export default 1;", ['scripts/a.ts:1:1']],
    ['a.js', "import { Audio as Sound } from 'incline'; export default Sound;", []],
    ['a.js', "import { Node2D, Audio as Sound } from 'incline'; export default [Node2D, Sound];", []],
    ['a.js', "import * as incline from 'incline'; export default incline;", []],
    ['a.js', "export { Audio } from 'incline';", []],
    ['a.js', "import { a } from './incline'; export default a;", []],
    ['a.js', "/*\nimport { Audio } from 'incline';\n*/\n// import 'incline'\nexport default `\nimport { Audio } from 'incline';\n`;", []],
    ['a.coffee', "import { Audio as Sound } from 'incline'\nexport default Sound", []],
    ['a.coffee', "# import { Audio } from 'incline'\nexport default \"import 'incline'\"", []],
  ])('in %s, as %j', async (name, source, places) => {
    const { ignored } = await build({ [`scripts/${name}`]: source, 'scripts/incline.js': 'export const a = 1;' });
    expect(ignored.map(({ path, line, column }) => `${path}:${line}:${column}`)).toEqual(places);
  });
});

test('a page can take what scripts write to the console, except where they have a console of their own', async () => {
  const files = {
    'scripts/a.ts': `console.log('plain'); { const console = { log: () => {} }; console.log('own'); }`,
    'scripts/b.coffee': `console.warn 'coffee'`,
  };
  const written: string[] = [];
  const write = (text: string) => void written.push(text);
  Object.assign(globalThis, { testConsole: { log: write, warn: write } });
  const { loadScript } = await load(files, { console: 'testConsole' });
  await loadScript('scripts/a.ts');
  await loadScript('scripts/b.coffee');
  expect(written).toEqual(['plain', 'coffee']);
  expect((await build(files)).code).toContain('console.log("plain")');
});
