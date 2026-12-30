/** Scripts have the names of Incline without importing them. What the script editor knows about that, in each language. */
import { INCLINE_NAMES } from '@triangle/scripts';
import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { answers } from '../src/scripts/answers.ts';
import type { TextEdit } from '../src/scripts/protocol.ts';
import { typeFiles } from '../static-files.ts';

beforeAll(() => { answers.start(typeFiles()); });
beforeEach(() => { answers.clear(); });

/** The same script in each language. The `|` is where a question is about. */
const SCRIPTS = {
  'scripts/a.ts': (line: string) => `// A coin\nexport default class Coin extends Node2D {\n  @expose worth = 1;\n\n  override onReady() {\n    ${line};\n  }\n}\n`,
  'scripts/a.js': (line: string) => `// A coin\nexport default class Coin extends Node2D {\n  @expose worth = 1;\n\n  onReady() {\n    ${line};\n  }\n}\n`,
  'scripts/a.coffee': (line: string) => `# A coin\nexport default class Coin extends Node2D\n  worth: 1\n\n  onReady: ->\n    ${line.replaceAll('this.', '@')}\n`,
} as const;
const PATHS = Object.keys(SCRIPTS) as (keyof typeof SCRIPTS)[];

function put(path: string, code: string): { code: string; at: number } {
  const at = code.indexOf('|');
  const text = code.replace('|', '');
  answers.update({ [path]: text });
  return { code: text, at };
}
const problems = (path: string, code: string): [string, string][] => {
  answers.update({ [path]: code });
  return answers.check(path).map(({ from, to, message }) => [code.slice(from, to), message.split('\n')[0]!]);
};
const apply = (code: string, edits: readonly TextEdit[]): string => [...edits].sort((a, b) => b.from - a.from).reduce((text, { from, to, text: next }) => text.slice(0, from) + next + text.slice(to), code);

describe.each(PATHS)('in %s', (path) => {
  const script = SCRIPTS[path];
  const isCoffee = path.endsWith('.coffee');

  test('the names of Incline are known, and mistakes are at their places', () => {
    expect(problems(path, script('this.position.x = Random.range(1, this.worth)'))).toEqual([]);
    expect(problems(path, script('Random.rang(1, 2)'))).toEqual([['rang', expect.stringMatching(/'rang' does not exist/)]]);
    expect(problems(path, script('Rando.range(1, 2)'))).toEqual([['Rando', expect.stringMatching(/Cannot find name 'Rando'/)]]);
  });

  test('an empty script is offered all of them, each with help', () => {
    const { at } = put(path, '|');
    const { list } = answers.complete(path, at);
    for (const name of INCLINE_NAMES) {
      const found = list.filter((each) => each.name === name);
      expect(found, name).toHaveLength(1);
      expect(found[0], name).not.toHaveProperty('source');
      const { signature, docs, edits } = answers.details(path, at, name)!;
      expect(signature, name).toMatch(new RegExp(`\\b${name}\\b`));
      expect(signature, name).not.toMatch(/alias|import/);
      expect([docs === '', edits], name).toEqual([false, []]);
    }
    expect(list.find(({ name }) => name === 'Node2D')?.kind).toBe('class');
  });

  test('names of its own win', () => {
    const own = isCoffee ? 'class Audio\n  loudness: 1\nnew Audio().loud|ness' : 'class Audio { loudness = 1; }\nnew Audio().loud|ness;';
    const { at } = put(path, own);
    expect(answers.check(path)).toEqual([]);
    expect(answers.hover(path, at)?.signature).toMatch(/Audio\.loudness: number/);
    expect(problems(path, isCoffee ? 'read = (Input) -> Input + 1\nread 1' : 'export const read = (/** @type {number} */ Input: number) => Input + 1;\nread(1);'.replace(path.endsWith('.ts') ? '/** @type {number} */ ' : ': number', ''))).toEqual([]);
  });

  test('those of the browser with the same name are not in the way', () => {
    const { at } = put(path, script('Audio.play|OneShot("a.wav")'));
    expect(answers.check(path)).toEqual([]);
    expect(answers.hover(path, at)?.signature).toMatch(/playOneShot/);
  });

  test('importing it anyway changes nothing, also with a new name', () => {
    const end = isCoffee ? '' : ';';
    expect(problems(path, `import { Node2D, Random } from 'incline'${end}\n${script('this.position.x = Random.range(1, this.worth)')}`)).toEqual([]);
    expect(problems(path, `import { Audio as Sound } from 'incline'${end}\n${script('Sound.play("a.wav"); Audio.play("b.wav")')}`)).toEqual([]);
  });

  test('help, uses, the outline and calls are at their places', () => {
    const { code, at } = put(path, script('this.wor|th = Random.range(1, 2)'));
    const help = answers.hover(path, at)!;
    expect([code.slice(help.from, help.to), help.signature]).toEqual(['worth', expect.stringMatching(/Coin\.worth: number/)]);
    expect(answers.references(path, at).map(({ from, to, line }) => [code.slice(from, to), line])).toEqual([['worth', 3], ['worth', 6]]);
    expect(answers.definition(path, at)).toMatchObject([{ path, line: 3, from: code.indexOf('worth') }]);
    expect(answers.references(path, code.indexOf('Random')).map(({ from, to }) => code.slice(from, to))).toEqual(['Random']);
    expect(answers.definition(path, code.indexOf('Random'))).toMatchObject([{ path: expect.stringMatching(/^incline\//) }]);
    expect(answers.outline(path).map(({ name, line }) => [name, line]).sort()).toEqual([['Coin', 2], ['onReady', 5], ['worth', 3]]);
    const call = put(path, script('Random.range(1, |)'));
    expect(answers.signature(path, call.at)).toMatchObject({ active: 1 });
    const class_ = put(path, code.replace('Node2D', 'Node|2D'));
    expect(answers.hover(path, class_.at)?.signature).toMatch(/^class Node2D$/);
  });

  test('what a call takes is told with its settings, and the outline has the names', () => {
    const { at } = put(path, script('Audio.pl|ay("a.wav")'));
    const help = answers.hover(path, at)!;
    expect(help.parts!.map(({ name }) => name)).toEqual(expect.arrayContaining(['options.bus', 'options.volume', 'options.loop']));
    expect(help.parts!.every(({ docs }) => docs !== '')).toBe(true);
    put(path, script('1').replaceAll('onReady: ->', 'onUpdate: (dt) ->').replaceAll(/onReady\(\)/g, path.endsWith('.ts') ? 'onUpdate(dt: number, more = [1, 2])' : 'onUpdate(dt, more = [1, 2])'));
    expect(answers.outline(path).find(({ name }) => name === 'onUpdate')?.takes).toEqual(isCoffee ? ['dt'] : ['dt', 'more']);
  });

  test('its names have their colors', () => {
    const { code } = put(path, script('Random.range(1, 2)'));
    expect(answers.api(path).names.map(({ from, to, kind }) => `${code.slice(from, to)}: ${kind}`)).toEqual(['Node2D: class', ...(isCoffee ? [] : ['expose: function']), 'onReady: function', 'Random: class', 'range: function']);
  });

  test('things of other scripts are still imported, at the top', () => {
    answers.update({ 'scripts/door.ts': 'export class Door {}\n' });
    const { code, at } = put(path, script('const it = new Doo|').replace(isCoffee ? 'const ' : '#', ''));
    const found = answers.complete(path, at).list.find(({ name, source }) => name === 'Door' && source !== undefined)!;
    const { edits } = answers.details(path, at, 'Door', found.source, found.data)!;
    const line = `import { Door } from './door'${isCoffee ? '' : ';'}`;
    expect(apply(code, edits)).toBe(isCoffee ? code.replace('# A coin\n', `# A coin\n${line}\n\n`) : `${line}\n\n${code}`);
  });

  test('correcting the spelling knows them', () => {
    const { code } = put(path, script('Randon.range(1, 2)'));
    const [problem] = answers.check(path);
    const fixes = answers.fixes(path, problem!.from, problem!.to, problem!.code);
    expect(fixes.map(({ edits }) => apply(code, edits))).toContain(code.replace('Randon', 'Random'));
  });

  test('formatting only touches the script', () => {
    const { code } = put(path, script('Random.range( 1,2 )'));
    expect(apply(code, answers.format(path)!)).toBe(code.replace('( 1,2 )', '(1, 2)'));
  });
});

test('types need no import in TypeScript, and in the comments of the others', () => {
  expect(problems('scripts/a.ts', 'export let routes: RouteMap | null = null;\nroutes = 1;\nexport const wrap = (text: Text) => { text.wrap = 1; };')).toEqual([['routes', expect.stringMatching(/'number' is not assignable/)]]);
  expect(problems('scripts/a.js', '/** @type {RouteMap} */\nexport let routes;\nroutes = 1;')).toEqual([['routes', expect.stringMatching(/'number' is not assignable/)]]);
  expect(problems('scripts/a.coffee', 'export class A\n  ###* @type {RouteMap} ###\n  routes: null\n  set: -> @routes = 1')).toEqual([['@routes', expect.stringMatching(/'number' is not assignable/)]]);
  expect(problems('scripts/b.js', '/** @typedef {{ height: number }} Layer */\n/** @type {Layer} */\nexport const layer = { height: 1 };\nlayer.heigth;')).toEqual([['heigth', expect.anything()]]);
});

test('a name that a comment says to leave unchecked stays so', () => {
  expect(problems('scripts/a.js', '// Not mine\n// @ts-nocheck\nRandom.rang(1);')).toEqual([]);
});

test('members of something unknown are not mixed up with the names of Incline', () => {
  const { at } = put('scripts/a.js', '// @ts-nocheck\nexport const read = (thing) => { thing.own = 1; thing.| };');
  const names = answers.complete('scripts/a.js', at).list.map(({ name }) => name);
  expect(names).toContain('own');
  expect(names).not.toContain('Random');
});

test('a script that is only half written still has them', () => {
  const { at } = put('scripts/a.ts', 'export default class Coin extends Node2D {\n  override onReady() {\n    Random.|');
  expect(answers.complete('scripts/a.ts', at).list.map(({ name }) => name)).toContain('range');
});

test('a script is written in the other kind of JavaScript', () => {
  put('scripts/a.ts', '/** A coin. */\nexport default class Coin extends Node2D {\n  /** What it gives. */\n  @expose({ min: 1 }) private worth: number = 1;\n\n  // Goes round\n  override onUpdate(dt: number): void {\n    const how = this.worth as number;\n\n    this.rotation += how * dt;\n  }\n}\n');
  const js = answers.inLanguage('scripts/a.ts', 'js')!;
  expect(js.replaceAll(/^ +/gm, '')).toBe('/** A coin. */\nexport default class Coin extends Node2D {\n/** What it gives. */\n@expose({ min: 1 })\nworth = 1;\n\n// Goes round\nonUpdate(dt) {\nconst how = this.worth;\n\nthis.rotation += how * dt;\n}\n}\n');
  put('scripts/b.coffee', '#** A coin.\nexport default class Coin extends Node2D\n  worth: 1\n');
  expect(answers.inLanguage('scripts/b.coffee', 'js')).toMatch(/class Coin extends Node2D/);
  put('scripts/a.ts', 'export default class {{');
  expect(answers.inLanguage('scripts/a.ts', 'js')).toBe(null);
});
