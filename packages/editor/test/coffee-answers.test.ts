/** What the script editor knows about CoffeeScript: places, types, completions, fixes. */
import { readFileSync } from 'node:fs';
import { buildScripts } from '@triangle/scripts';
import * as esbuild from 'esbuild';
import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { answers } from '../src/scripts/answers.ts';
import type { TextEdit } from '../src/scripts/protocol.ts';
import { typeFiles } from '../static-files.ts';

const A = 'scripts/a.coffee';
beforeAll(() => { answers.start(typeFiles()); });
beforeEach(() => { answers.clear(); });

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
/** Puts the code into a script, and returns where the `|` in it was. */
function at(code: string, path = A): number {
  answers.update({ [path]: code.replace('|', '') });
  return code.indexOf('|');
}
/** A script with these lines in `onReady`. */
const ready = (...lines: string[]): string => `import { Node2D, Random } from 'incline'\n\nexport default class Coin extends Node2D\n  worth: 5\n  names: ['a']\n\n  onReady: ->\n${lines.map((line) => `    ${line}\n`).join('')}`;
const textOf = (path: string, { from, to }: { from: number; to: number }, code: string): string => (path === A ? code : '').slice(from, to);
const apply = (code: string, edits: readonly TextEdit[]): string => [...edits].sort((a, b) => b.from - a.from).reduce((text, { from, to, text: next }) => text.slice(0, from) + next + text.slice(to), code);
const problems = (code: string): [string, string][] => { answers.update({ [A]: code }); return answers.check(A).filter(({ severity }) => severity === 'error').map((each) => [textOf(A, each, code), each.message.split('\n')[0]!]); };
const names = (code: string): string[] => answers.complete(A, at(code)).list.map(({ name }) => name);
const hovered = (code: string): string | undefined => answers.hover(A, at(code))?.signature;

describe('errors', () => {
  test('are none in code that is right', () => {
    answers.update({ 'scripts/helpers.js': 'export const help = 1;', 'scripts/other.js': 'export default 1;' });
    expect(problems(read('./every-syntax.coffee'))).toEqual([]);
    for (const path of ['../../incline/samples/spawner.coffee', '../../../games/three-languages/scripts/drop.coffee']) expect(problems(read(path))).toEqual([]);
    answers.update({ 'triangle-names.d.ts': read('../../incline/samples/names.d.ts').replace('Mute: ', "Coins: import('incline').Label;\n    Mute: ") });
    expect(problems(read('../../incline/samples/start.coffee'))).toEqual([]);
    answers.update({ 'scripts/turning.ts': read('../../../games/three-languages/scripts/turning.ts') });
    expect(problems(read('../../../games/three-languages/scripts/fountain.coffee'))).toEqual([]);
  });

  test.each([
    'x = "#{2}"; print = x is "2"',
    "f = ({ @worth, b, c = 1 } = {}) => b\n    f { b: 1, d: 2 }",
    'f = (@worth, worth) => worth\n    f 1, 2',
    "found = null\n    @every 1, => found = @scene.find 'x'\n    found.destroy() if found",
    'found = undefined\n    each = => found = 1\n    found?.toFixed 2',
    'Old = (x) -> @x = x\n    made = new Old 1',
    'a = @scene.find("x")\n    a?.position.x += 1',
    'if window? then window.close()',
    'nowhere?.close()',
    '@constructor.exposed = []',
    'text = if @worth > 1 then "many" else "one"\n    text = text.toUpperCase()',
    'list = []\n    list.push each for each in @names\n    list.length',
    'result = 0\n    result += n for n in [1..3]\n    @every 1, => result += 1',
    "for name, value of { a: 1, b: 2 }\n      value.toFixed 1",
    '[a, b] = [1, "2"]\n    b.trim()',
    'try JSON.parse "1" catch error then error.message',
    "@worth = if @names then 1\n    switch @worth\n      when 1, 2 then @worth = 3",
    'await @wait 1\n    @tween @position, { x: 1 }, duration: 1',
    "{ x, y } = @position\n    [x, y] = [y, x]",
    'handler = (event) -> event.x\n    handler x: 1',
    '@later = []\n    @later.push => @worth',
    'total = (n for n in [1..3] when n > 1).length\n    total.toFixed()',
  ])('are none for %s', (line) => expect(problems(ready(line))).toEqual([]));

  test('do not tell to install something', () => expect(problems(ready("x = require 'fs'"))).toEqual([["'fs'", "Cannot find name 'fs'."]]));

  test.each<[line: string, place: string, message: RegExp]>([
    ['Random.rang 1, 2', 'rang', /'rang' does not exist/],
    ['@worth.toFixd 2', 'toFixd', /'toFixd' does not exist on type 'number'/],
    ['text = "#{@wort}"; print = text', 'wort', /'wort' does not exist/],
    ["Random.range 1, 'two'", "'two'", /not assignable to parameter of type 'number'/],
    ['x = (n.lenght for n in @names)', 'lenght', /'lenght' does not exist on type 'string'/],
    ['return unless wort', 'wort', /Cannot find name 'wort'/],
    ['speed = 1; speed = speed.trim()', 'trim', /'trim' does not exist on type 'number'/],
    ["@every 2, => @scene.spwn 'x'", 'spwn', /'spwn' does not exist/],
    ["@position.x = 'a'", '@position.x', /'string' is not assignable to type 'number'/],
  ])('are at the word: %s', (line, place, message) => expect(problems(ready(line))).toEqual([[place, expect.stringMatching(message)]]));

  test('in the grammar are all found, and the rest is still checked', () => {
    const found = problems(ready('a = [1, 2', 'Random.rang 1, 2', 'b = = 3', '@worth.toFixd 1'));
    expect(found.map(([, message]) => message)).toEqual([expect.stringMatching(/missing \]|unexpected/), expect.stringMatching(/unexpected =/), expect.stringMatching(/rang/), expect.stringMatching(/toFixd/)]);
  });

  test('in the grammar do not make names unknown that the wrong line makes', () => {
    expect(problems(ready('total = = 3', '@count = )', 'Random.range total, @count'))).toHaveLength(2);
  });

  test('about fields that every node has are the same as in TypeScript', () => {
    const inClass = (field: string): [string, string][] => problems(ready('1').replace('worth: 5', field));
    expect(inClass('visible: no\n  z: 4')).toEqual([]);
    expect(inClass('visible: 3')).toEqual([['visible', expect.stringMatching(/'visible' .*not assignable/)]]);
    expect(inClass('body: 3')).toEqual([['body', expect.stringMatching(/'body' .*not assignable/)]]);
  });

  test('know the elements of the project, and what a comment says that a name is', () => {
    answers.update({ 'triangle-names.d.ts': read('../../incline/samples/names.d.ts') });
    expect(problems(ready("@scene.find('Mute').txt = 'x'"))).toEqual([['txt', expect.stringMatching(/'txt' does not exist on type 'Button'/)]]);
    const code = ready("label = ###* @type {Label} ### @scene.find 'Percent'", "label.text = 'x'", 'label.texd = 1').replace('Random }', 'Random, Label }');
    expect(problems(code)).toEqual([['texd', expect.stringMatching(/'texd' does not exist on type 'Label'/)]]);
  });

  test('are the same for the types that the README of Incline shows', () => {
    const code = (body: string): string => `import { Label, Node2D } from 'incline'\n\nexport default class Coin extends Node2D\n  ###* @type {Label | null} ###\n  target: null\n  health: 5\n\n  ###* @param {number} amount ###\n  hurt: (amount) -> @health -= amount\n\n  onReady: ->\n    ${body}\n`;
    expect(problems(code("@hurt 1\n    @target = @scene.find 'x'\n    @target.text = 'x'\n    @target.texd = 1"))).toEqual([['texd', expect.stringMatching(/'texd' does not exist on type 'Label'/)]]);
    expect(problems(code("@hurt 'x'"))).toEqual([["'x'", expect.stringMatching(/not assignable to parameter of type 'number'/)]]);
    expect(problems(code("###* @type {Label} ###\n    score = @scene.find 'x'\n    score.text = 'x'\n    score.texd = 1"))).toEqual([['texd', expect.stringMatching(/'texd' does not exist on type 'Label'/)]]);
    const js = "import { Label, Node2D } from 'incline';\nexport default class Coin extends Node2D {\n  onReady() {\n    /** @type {Label} */\n    const score = this.scene.find('Score');\n    score.text = '0';\n    score.texd = 1;\n  }\n}\n";
    answers.update({ 'scripts/b.js': js });
    expect(answers.check('scripts/b.js').filter(({ severity }) => severity === 'error').map(({ from, to }) => js.slice(from, to))).toEqual(['texd']);
  });

  test('about names in @exposed are at the name', () => {
    expect(problems(ready('1').replace('worth: 5', "worth: 5\n  @exposed: ['worht']"))).toEqual([["'worht'", expect.stringMatching(/worht/)]]);
    expect(problems(ready('1').replace('worth: 5', 'worth: 5\n  @exposed: { worth: { mix: 1 } }'))).toEqual([['mix', expect.stringMatching(/mix/)]]);
    expect(problems(ready('1').replace('worth: 5', "worth: 5\n  @exposed: { worth: { min: 1, type: 'angle' } }"))).toEqual([]);
  });

  test('about in and of name the other word', () => {
    expect(problems(ready("x = 'a' in @position"))).toEqual([['@position', expect.stringMatching(/“of”/)]]);
    expect(problems(ready('for x in new Set [1] then x'))).toEqual([['new Set [1]', expect.stringMatching(/“from”/)]]);
  });
});

describe('errors in what CoffeeScript passes on, and the game could not start with', () => {
  test.each<[line: string, place: string, message: RegExp]>([
    ['x = <-/>', '<-/>', /HTML tag/],
    ['x = <div a="b">hi {@worth}</div>', '<div a="b">hi {@worth}</div>', /HTML tag/],
    ['x = <></>', '<></>', /HTML tag/],
    ['break if @worth', 'break', /only be in a loop/],
    ['each = -> continue', 'continue', /only be in a loop/],
    ['for x in [1, 2] then @every 1, -> break', 'break', /only be in a loop/],
    ['x = /(/', '/(/', /pattern/],
    ['x = ///(///', '///(///', /pattern/],
    ['x = `a b`', '`a b`', /JavaScript/],
    ['x = `<b/>`', '`<b/>`', /JavaScript/],
  ])('%s', (line, place, message) => expect(problems(ready(line))).toEqual([[place, expect.stringMatching(message)]]));

  test('a tag that is never closed', () => {
    expect(problems(ready('x = @worth <b> 2'))).toEqual([[expect.stringMatching(/<?b/), expect.stringMatching(/HTML tag.*space after the </)]]);
  });

  test('a return outside of functions, and a second default export', () => {
    expect(problems(`return if 1\n${ready('1')}`)).toEqual([['return', expect.stringMatching(/only be in a function/)]]);
    expect(problems(`${ready('1')}\nexport default 5`)).toEqual([['export default 5', expect.stringMatching(/one default export/)]]);
  });

  test.each([
    'for x in [1, 2] then break if x',
    'loop\n      switch @worth\n        when 1 then continue\n        else break',
    'switch @worth\n      when 1 then break',
    'break while @worth',
    'x = @worth < 2 or 1 <2',
    'x = `1 + 2`',
    'x = /(?<a>.)\\k<a>/.test "x"',
    'x = ///\n      a (b)  # text (\n    ///g',
    'x = ///#{@worth}(///',
    'return if @worth',
  ])('are none for %s', (line) => expect(problems(ready(line))).toEqual([]));

  test('are none for JavaScript in the body of a class, or for a loop that has a mistake itself', () => {
    expect(problems(ready('1').replace('worth: 5', 'worth: 5\n  `get twice() { return 2; }`'))).toEqual([]);
    expect(problems(ready('while (1', '  break'))).toHaveLength(1);
  });

  test('are none for all of the syntax, which can be built, too', async () => {
    const files: Record<string, string> = { [A]: read('./every-syntax.coffee'), 'scripts/helpers.js': 'export const help = 1;', 'scripts/other.js': 'export default 1;' };
    await expect(buildScripts({ esbuild, scripts: [A], read: async (path) => files[path] ?? null, incline: 'incline' })).resolves.toBeDefined();
  });

  test('are said as clearly in JavaScript', () => {
    answers.update({ 'scripts/b.js': 'export const x = <div>hi</div>;' });
    expect(answers.check('scripts/b.js').map(({ message }) => message)).toEqual([expect.stringMatching(/HTML tags/)]);
  });
});

describe('help', () => {
  test.each<[code: string, signature: RegExp]>([
    [ready('1') + '\n  onUpdate: (d|t) -> dt', /dt: number/],
    [ready('@wor|th'), /Coin\.worth: number/],
    [ready('na|me = @names[0]'), /name: string/],
    [ready('for ea|ch in @names then each'), /each: string/],
    [ready('for i in [1..3] then i|'), /i: number/],
    [ready('sizes = (n.length for n in @names)', 'si|zes'), /sizes: number\[\]/],
    [ready("size = switch @worth\n      when 1 then 'a'\n      else 'b'", 's|ize'), /size: string/],
    [ready('@count = 1', '@cou|nt'), /Coin\.count: number/],
    [ready('{ x, y } = @position', 'x|'), /x: number/],
    [ready('count = 0', '@every 1, => count += 1', 'co|unt'), /count: number/],
    ['###* @param {number} n ###\ndouble = (n) -> n * 2\ndou|ble 1', /double: \(n: number\) => number/],
    ['class A\n  ###* How fast\n   @type {number} ###\n  speed: null\nnew A().spe|ed', /A\.speed: number/],
    [ready('Ran|dom.range 1, 2'), /Random/],
  ])('has the type in %j', (code, signature) => expect(hovered(code)).toMatch(signature));

  test('names the word that it is about', () => {
    const code = ready('@scene.find|All()');
    const found = answers.hover(A, at(code))!;
    expect(code.replace('|', '').slice(found.from, found.to)).toBe('findAll');
    expect(found.docs).not.toBe('');
  });

  test('shows what a call takes, with and without parentheses', () => {
    for (const line of ['Random.range |', 'Random.range 1, |', 'Random.range(1, |)']) {
      const found = answers.signature(A, at(ready(line)));
      expect(found).toMatchObject({ active: line.includes(',') ? 1 : 0, parameters: [expect.stringContaining('number'), expect.stringContaining('number')] });
    }
    expect(answers.signature(A, at(ready('x = |')))).toBeNull();
  });

  test('lists what is in the script', () => {
    const code = ready('x = 1') + "  @exposed: ['worth']\n  onUpdate: (dt) => 1\n\nhelp = -> 1\n";
    answers.update({ [A]: code });
    expect(answers.outline(A).map(({ name, depth, line }) => [name, depth, line])).toEqual([['Coin', 0, 3], ['worth', 1, 4], ['names', 1, 5], ['onReady', 1, 7], ['exposed', 1, 9], ['onUpdate', 1, 10], ['help', 0, 12]]);
  });
});

describe('completions', () => {
  test.each<[code: string, has: string[], hasNot: string[]]>([
    [ready('@worth.|'), ['toFixed'], ['worth']],
    [ready('@|'), ['worth', 'scene', 'every'], ['Random']],
    [ready('@wo|'), ['worth'], []],
    [ready('for each in @names', '  each.|'), ['toUpperCase'], []],
    [ready('x = @names[0].le|', 'b = = 3'), ['length'], []],
    [ready('b = = 3', 'if a', '  c = (', '@worth.|', 'd'), ['toFixed'], []],
    [ready('"a #{@worth.|}"'), ['toFixed'], []],
    [ready('@every 2, => @scene.|'), ['spawn'], []],
    [ready('for child in @children', '  child.|'), ['position'], []],
    [ready("@scene.spawn 'x', posi|"), ['position'], []],
    [ready("@scene.spawn 'x',", '  position: [0, 0]', '  par|'), ['parent'], ['Random']],
    [ready('w|'), ['when', 'while'], ['with']],
    [ready('u|'), ['unless', 'until'], []],
    [ready('|'), ['Random', 'if', 'and', 'isnt', 'yes'], ['var', 'const', 'function', 'enum', '__triIn']],
    [ready('1') + '\n  on|', ['onUpdate', 'onDestroy'], ['Random', 'onReady']],
    [ready('1').replace('worth: 5', "worth: 5\n  @exposed: ['|']"), ['worth', 'names'], []],
    [ready('1').replace('worth: 5', "worth: 5\n  @exposed:\n    worth: { mi| }"), ['min'], ['Random']],
    ["import { Ran| } from 'incline'", ['Random'], []],
  ])('in %j', (code, has, hasNot) => {
    const found = names(code);
    expect(found).toEqual(expect.arrayContaining(has));
    expect(found.filter((name) => hasNot.includes(name))).toEqual([]);
  });

  test('of names in quotes know the project', () => {
    answers.update({ 'names.d.ts': "export {};\ndeclare module 'incline' { interface ProjectNames { buttons: 'jump' | 'fire'; } }" });
    expect(names(ready("Input.pressed '|'").replace('Random', 'Input')).sort()).toEqual(['fire', 'jump']);
  });

  test('of methods to override are written in CoffeeScript', () => {
    const code = ready('1') + '\n  onUp|';
    const found = answers.complete(A, at(code)).list.find(({ name }) => name === 'onUpdate');
    expect(found?.insert).toBe('onUpdate: (dt) ->\n  ');
  });

  test('import what they need, and explain it', () => {
    answers.update({ 'scripts/door.ts': 'export class Door {}\n' });
    for (const [name, result] of [['Rect', "import { Node2D, Random, Rect } from 'incline'\n"], ['Door', "import { Node2D, Random } from 'incline'\nimport { Door } from './door'\n"]] as const) {
      const code = ready(`x = ${name.slice(0, 2)}|`);
      const place = at(code);
      const found = answers.complete(A, place).list.find((each) => each.name === name && each.source !== undefined)!;
      const { edits, signature } = answers.details(A, place, name, found.source, found.data)!;
      expect(signature).toContain(name);
      expect(apply(code.replace('|', ''), edits).split('\nexport')[0]).toBe(result.trimEnd() + '\n');
    }
  });

  test('of Incline are offered in TypeScript too, where something of it is imported already', () => {
    const code = "import { Node2D } from 'incline';\nexport class Coin extends Node2D {}\nRec|\n";
    const place = at(code, 'scripts/b.ts');
    expect(answers.complete('scripts/b.ts', place).list.filter(({ name }) => name === 'Rect')).toEqual([expect.objectContaining({ source: 'incline' })]);
  });

  test('leave the script as it was for the next question', () => {
    const code = ready('@worth.|', '@worth.toFixd 1');
    answers.complete(A, at(code));
    expect(problems(code.replace('|', ''))).toEqual([['.', expect.stringMatching(/missing/)], ['toFixd', expect.stringMatching(/toFixd/)]]);
  });
});

describe('across files', () => {
  const B = 'scripts/b.ts';
  test('definitions and uses are found in both directions', () => {
    const coffee = "import { Door } from './b'\n\nexport class Room\n  size: 5\n  open: (door) -> door\nd = new Door()\nd.toggle()\n";
    const ts = "import { Room } from './a.coffee';\nexport class Door { toggle(): void { new Room().size.toFixed(); } }\n";
    answers.update({ [A]: coffee, [B]: ts });
    const [toggle] = answers.definition(A, coffee.indexOf('toggle'));
    expect(toggle).toMatchObject({ path: B, line: 2, from: ts.indexOf('toggle') });
    const [size] = answers.definition(B, ts.indexOf('size') + 1);
    expect(size).toMatchObject({ path: A, line: 4, from: coffee.indexOf('size'), to: coffee.indexOf('size') + 4, text: 'size: 5' });
    expect(answers.references(A, coffee.indexOf('size')).map(({ path, line }) => [path, line])).toEqual(expect.arrayContaining([[A, 4], [B, 2]]));
    expect(answers.check(B)).toEqual([]);
    expect(answers.hover(B, ts.indexOf('size') + 1)?.signature).toMatch(/size: number/);
  });

  test('uses of a name are its places, each once', () => {
    const code = ready('@worth = @worth + 1', 'total = @worth', 'total += 1', '@every 1, => total', '"#{total}"');
    answers.update({ [A]: code });
    const places = (from: number): string[] => answers.references(A, from).map((each) => code.slice(each.from, each.to));
    expect(places(code.indexOf('worth'))).toEqual(['worth', 'worth', 'worth', 'worth']);
    expect(places(code.indexOf('total'))).toEqual(['total', 'total', 'total', 'total']);
  });
});

describe('fixes', () => {
  const fixed = (code: string): string[] => {
    answers.update({ [A]: code });
    return answers.check(A).flatMap(({ from, to, code: number }) => answers.fixes(A, from, to, number)).map(({ edits }) => apply(code, edits));
  };
  test('correct the spelling', () => expect(fixed(ready('@worht'))).toContain(ready('@worth')));
  test('import what is missing', () => expect(fixed(ready('x = Rect.of 1, 2, 3, 4'))).toContain(ready('x = Rect.of 1, 2, 3, 4').replace('Random }', 'Random, Rect }')));
  test('add the @ that is missing', () => expect(fixed(ready('Random.range worth, 1'))).toContain(ready('Random.range @worth, 1')));
});

describe("Incline's names", () => {
  const named = (path: string, code: string): string[] => { answers.update({ [path]: code }); return answers.api(path).names.map(({ from, to, kind }) => `${code.slice(from, to)}: ${kind}`); };
  const expected = ['Node2D: class', 'Random: class', 'Node2D: class', 'exposed: function', 'visible: property', 'onReady: function', 'position: property', 'x: property', 'Random: class', 'range: function', 'scene: property', 'find: function', 'visible: property'];

  test('are known in CoffeeScript, and own names are not among them', () => {
    expect(named(A, "import { Node2D, Random } from 'incline'\n\nexport default class Coin extends Node2D\n  @exposed: { worth: { min: 1 } }\n  worth: 1\n  visible: no\n\n  onReady: ->\n    @position.x = Random.range 1, @worth\n    @scene.find 'x'\n    own = => @visible\n    own()\n")).toEqual(expected);
  });

  test('are the same in JavaScript and TypeScript', () => {
    const code = "import { Node2D, Random } from 'incline';\n\nexport default class Coin extends Node2D {\n  static exposed = { worth: { min: 1 } };\n  worth = 1;\n  visible = false;\n\n  onReady() {\n    this.position.x = Random.range(1, this.worth);\n    this.scene.find('x');\n    const own = () => this.visible;\n    own();\n  }\n}\n";
    expect(named('scripts/b.js', code)).toEqual(expected);
    expect(named('scripts/c.ts', code)).toEqual(expected);
  });

  test('are known through a script in between, for elements and for signals', () => {
    answers.update({ 'scripts/base.coffee': "import { Slider } from 'incline'\nexport default class Base extends Slider\n  max: 5\n  mine: 1\n" });
    expect(named(A, "import Base from './base'\n\nexport default class Volume extends Base\n  max: 10\n  mine: 2\n  onChange: -> @changed.on => @mine\n")).toEqual(['max: property', 'onChange: function', 'changed: property', 'on: function']);
  });
});

describe("Incline's names in a script with a mistake", () => {
  test('are found in the rest, and the line with it is said to be unread', () => {
    const code = ready('@position. = 1', '@scale.x = 2');
    answers.update({ [A]: code });
    const { names, unread } = answers.api(A);
    expect(names.map(({ from, to }) => code.slice(from, to))).toContain('scale');
    expect(unread.map(({ from, to }) => code.slice(from, to))).toEqual(['    @position. = 1']);
  });
});

describe('formatting', () => {
  const formatted = (code: string): string => { answers.update({ [A]: code }); return apply(code, answers.format(A)!); };

  test.each([
    ['a=1', 'a = 1'],
    ['a   =   b+c*2', 'a = b + c * 2'],
    ['a+=1', 'a += 1'],
    ['a = b -1', 'a = b -1'],
    ['a = b-1', 'a = b - 1'],
    ['a = -b', 'a = -b'],
    ['a = [1,2 ,3]', 'a = [1, 2, 3]'],
    ['a = [ 1, 2 ]', 'a = [1, 2]'],
    ['a = {b:1,c}', 'a = { b: 1, c }'],
    ['a = { }', 'a = {}'],
    ['f( a,b )', 'f(a, b)'],
    ['f (a)', 'f (a)'],
    ['f  a', 'f a'],
    ['f = (a,b=1)->a', 'f = (a, b = 1) -> a'],
    ['f = ( a )  =>  a', 'f = (a) => a'],
    ['f(->)', 'f(->)'],
    ['f = ->1', 'f = -> 1'],
    ['a = b  ?  c', 'a = b ? c'],
    ['a = b?c', 'a = b?c'],
    ['a = b?.c?.d', 'a = b?.c?.d'],
    ['a = b?', 'a = b?'],
    ['a = b==c or d&&e', 'a = b == c or d && e'],
    ['a = b[1..2]', 'a = b[1..2]'],
    ['f a...', 'f a...'],
    ['a = 1 ;b = 2', 'a = 1; b = 2'],
    ['a = "#{b+c}  d"', 'a = "#{b+c}  d"'],
    ['a = /b  c/ ', 'a = /b  c/'],
    ['a = 1    # why', 'a = 1    # why'],
    ['b = 1  \n# text  \n\n   \nc = 2', 'b = 1\n# text\n\n\nc = 2'],
    ['`a  =  1`', '`a  =  1`'],
    ['a::b = 1', 'a::b = 1'],
    ['a = b ** -c', 'a = b ** -c'],
    ['a++', 'a++'],
    ['a = !b', 'a = !b'],
    ['a = if b  then c  else d', 'a = if b then c else d'],
  ])('spaces: %s', (code, expected) => expect(formatted(`${code}\n`)).toBe(`${expected}\n`));

  test('makes every step of the indentation two spaces', () => {
    expect(formatted("class A\n    b: 1\n    c: ->\n        if @b\n            @b\n        else\n            2\n    d: 2\n")).toBe("class A\n  b: 1\n  c: ->\n    if @b\n      @b\n    else\n      2\n  d: 2\n");
    expect(formatted('f = ->\n\ta =\n\t\tb: 1\n\t\t# text\n\t\tc: 2\n')).toBe('f = ->\n  a =\n    b: 1\n    # text\n    c: 2\n');
  });

  test('moves long texts and comments along without changing them', () => {
    expect(formatted("f = ->\n    ###\n    One\n      two\n    ###\n    a = '''\n        x\n          y\n    '''\n    a\n")).toBe("f = ->\n  ###\n  One\n    two\n  ###\n  a = '''\n      x\n        y\n  '''\n  a\n");
  });

  test('leaves alone what is formatted, and code with a mistake', () => {
    for (const code of [read('./every-syntax.coffee'), read('../../incline/samples/spawner.coffee'), read('../../../games/three-languages/scripts/drop.coffee'), read('../../../games/three-languages/scripts/fountain.coffee')]) expect(formatted(code)).toBe(code);
    answers.update({ [A]: 'a=(1\nb=2\n' });
    expect(answers.format(A)).toBeNull();
  });
});
