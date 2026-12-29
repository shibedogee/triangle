import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { dartTools } from '@triangle/dart/node';
import * as esbuild from 'esbuild';
import * as incline from 'incline';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { exposedOptions } from '../../engine/src/runtime/expose.ts';
import { startTestGame, STEP } from '../../engine/test/runtime/fakes.ts';
import { buildScripts, type ScriptBuildError } from '../src/index.ts';

type Script = new () => incline.Node2D & Record<string, any>;
type Module = { default: Script } & Record<string, any>;

const build = (files: Record<string, string>) => buildScripts({ esbuild, scripts: Object.keys(files), read: async (path) => files[path] ?? null, incline: './incline.js', dart: dartTools });

let builds = 0;
let folder: string;
// Browsers have it.
Object.assign(globalThis, { self: globalThis });
beforeAll(async () => { folder = await mkdtemp(join(tmpdir(), 'triangle-dart-')); });
afterAll(() => rm(folder, { recursive: true }));

async function load(files: Record<string, string>): Promise<(path: string) => Promise<Module>> {
  Object.assign(globalThis, { incline });
  const { code } = await build(files);
  const names = Object.keys(incline).join(', ');
  const runnable = code.replaceAll('"./incline.js"', JSON.stringify(`data:text/javascript,export const { ${names} } = globalThis.incline`));
  const file = join(folder, `${builds++}.mjs`);
  await writeFile(file, runnable);
  return ((await import(/* @vite-ignore */ pathToFileURL(file).href)) as { loadScript: (path: string) => Promise<Module> }).loadScript;
}

const files = {
  'scripts/turning.ts': `
/** Turns a node. */
export class Turning extends Node2D {
  /** Turns in a second. */
  turns = 0.1;
  seen: string[] = [];
  override onUpdate(dt: number): void { this.rotation += this.turns * dt; }
  tell(what: string, times = 1): string { this.seen.push(what); return what.repeat(times); }
}
export const speeds = { slow: 1, fast: 3 };
export function double(value: number): number { return value * 2; }
`,
  'scripts/base.coffee': `
export default class Base extends Node2D
  @exposed: ['size']
  size: 0.5
  grow: (amount) -> @size += amount
`,
  'scripts/orbit.dart': `
import 'turning.ts';

enum Mood { calm, wild }

/// Moves in a circle.
class Orbit extends Turning {
  @Expose(min: 0, max: 10)
  double radius = 2;
  @expose
  int count = 3;
  @expose
  Mood mood = Mood.calm;
  @Expose(type: .node)
  String? target;
  @expose
  List<double> steps = [1, 2];
  int _angle = 0;
  final List<String> log = [];

  int get angle => _angle;
  String get summary => '$radius/$count/\${mood.name}/\${steps.length}/\$target';

  @override
  void onReady() {
    turns = 0.5;
    log.add('ready \${tell('ab', 2)} \${tell('c')} \${seen.length}');
    log.add('\${double$(4)} \${speeds['fast']}');
    every(0.5, () => log.add('tick'));
  }

  @override
  void onUpdate(double dt) {
    super.onUpdate(dt);
    _angle++;
    position.set(cos(_angle) * radius, sin(_angle) * radius);
  }

  double twice(double x, [double plus = 1]) => x * 2 + plus;
}
`,
  'scripts/enemy.dart': `
mixin Hurt on Node2D {
  int health = 10;
  void hurt([int by = 1]) { health -= by; if (health <= 0) onDeath(); }
  void onDeath();
}

abstract class Enemy extends Node2D with Hurt {
  @expose double speed = 1;
  String get kind;
  String describe() => '$kind with $health';
  @override
  void onDeath() => destroy();
}
`,
  'scripts/slime.dart': `
import 'enemy.dart';

class Slime extends Enemy {
  @override
  String get kind => 'slime';
  @override
  void onUpdate(double dt) => position.x += speed * dt;
}
`,
  'scripts/boss.ts': `
import Slime from './slime.dart';
export default class Boss extends Slime {
  lives = 3;
  override get kind(): string { return 'boss'; }
  override describe(): string { return super.describe() + '!'; }
  override onUpdate(dt: number): void { super.onUpdate(dt); this.position.y += 1; }
}
`,
  'scripts/tiny.coffee': `
import Slime from './slime.dart'
export default class Tiny extends Slime
  @exposed: ['health']
  health: 2
  onDeath: -> @died = true
`,
  'scripts/grown.dart': `
import 'base.coffee';
class Grown extends Base {
  void more() { grow(2); }
}
`,
  // Incline has this one too.
  'scripts/route.dart': "class Path {\n  int length = 7;\n}\n",
  'scripts/maker.dart': `
import 'orbit.dart';
import 'route.dart';
class Maker extends Node2D {
  late final Orbit orbit;
  @override
  void onReady() {
    orbit = Orbit()..radius = 5;
    add(orbit);
    orbit.name = 'made';
    final _Spark spark = _Spark('spark');
    add(spark);
  }
  String found() => '\${find<Orbit>('made')?.radius} \${find<Node2D>('spark')} \${Path().length}';
}
class _Spark extends Node2D {
  _Spark(super.name);
  int age = 0;
}
`,
};

let loadScript: (path: string) => Promise<Module>;
let modules: Record<string, Module>;
beforeAll(async () => {
  loadScript = await load(files);
  modules = Object.fromEntries(await Promise.all(Object.keys(files).filter((path) => !/turning/.test(path)).map(async (path) => [path, await loadScript(path)])));
}, 60_000);

const start = async (nodes: object[]) => {
  const game = await startTestGame({ nodes: nodes as never, scripts: modules as never });
  return { ...game, step: () => game.game.advance(STEP), node: (name: string): any => game.game.scene.find(name) };
};

describe('scripts in Dart', () => {
  test('are classes that the editor and the other languages can use', () => {
    const { default: Orbit, Mood } = modules['scripts/orbit.dart']!;
    expect(Orbit.name).toBe('Orbit');
    expect(Mood).toEqual({ calm: 'calm', wild: 'wild' });
    expect(Object.fromEntries(exposedOptions(Orbit))).toEqual({ radius: { min: 0, max: 10 }, count: { step: 1 }, mood: { choices: ['calm', 'wild'] }, target: { type: 'node' }, steps: {} });
    const orbit = new Orbit();
    expect(orbit).toMatchObject({ radius: 2, count: 3, mood: 'calm', target: null, steps: [1, 2], angle: 0, turns: 0.1 });
    expect(orbit.twice(2)).toBe(5);
    expect(orbit.twice(2, 3)).toBe(7);
    expect(() => { orbit.radius = 'a'; }).toThrow('Orbit.radius: the text "a" was given, but it has to be a double');
    expect(() => { orbit.mood = 'odd'; }).toThrow('Orbit.mood: "odd" isn\'t one of "calm", "wild"');
  });

  test('run in the engine and extend a script in TypeScript', async () => {
    const { step, node, errors } = await start([
      { name: 'planet', script: { file: 'scripts/orbit.dart', props: { radius: 4, mood: 'wild', target: 'sun' } } }, { name: 'sun' },
    ]);
    expect(errors).toEqual([]);
    const planet = node('planet');
    expect(planet.summary).toBe('4/3/wild/2/sun');
    step();
    expect(planet.angle).toBeGreaterThan(0);
    expect(planet.position.x).toBeCloseTo(4 * Math.cos(planet.angle));
    expect(planet.rotation).toBeCloseTo(0.5 * STEP * planet.angle);
    for (let index = 0; index < 40; index++) step();
    expect(planet.log).toEqual(['ready abab c 2', '8 3', 'tick']);
    expect(errors).toEqual([]);
  });

  test('are extended by scripts in TypeScript and CoffeeScript', async () => {
    const { step, node, errors } = await start([
      { name: 'slime', script: { file: 'scripts/slime.dart', props: { speed: 60 } } },
      { name: 'boss', script: { file: 'scripts/boss.ts', props: { speed: 120 } } },
      { name: 'tiny', script: { file: 'scripts/tiny.coffee' } },
    ]);
    const [slime, boss, tiny] = ['slime', 'boss', 'tiny'].map(node);
    expect([slime.describe(), boss.describe(), tiny.describe()]).toEqual(['slime with 10', 'boss with 10!', 'slime with 2']);
    step();
    expect([slime.position.x, boss.position.x, boss.position.y]).toEqual([1, 2, 1]);
    boss.hurt(4);
    expect([boss.health, boss.lives]).toEqual([6, 3]);
    tiny.hurt(2);
    expect(tiny.died).toBe(true);
    slime.hurt(10);
    step();
    expect(node('slime')).toBe(null);
    expect(errors).toEqual([]);
  });

  test('extend a script in CoffeeScript, and make nodes by themselves', async () => {
    const { step, node, errors } = await start([
      { name: 'grown', script: { file: 'scripts/grown.dart', props: { size: 1 } } }, { name: 'maker', script: { file: 'scripts/maker.dart' } },
    ]);
    const grown = node('grown');
    grown.more();
    expect(grown.size).toBe(3);
    step();
    expect(node('maker').found()).toBe('5 _Spark "spark" 7');
    expect(node('made')).toBeInstanceOf(modules['scripts/orbit.dart']!.default);
    expect(node('made').angle).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });
});

test('new code takes over while the game runs, and what the game has changed stays', async () => {
  const walker = (speed: number, text: string) => ({ 'scripts/walker.dart': `
enum Mood { calm, wild }
class Walker extends Node2D {
  @expose double speed = ${speed};
  double _way = 0;
  int hits = 0;
  Mood mood = Mood.calm;
  final friends = <Node2D>[];
  List<Walker> others = [];
  @override
  void onReady() { if (others.isEmpty) others.add(this); }
  @override
  void onUpdate(double dt) { _way += speed; }
  String tell() => '${text} $_way $hits \${mood.name} \${others.length} \${others.first == this}';
}
` });
  const path = 'scripts/walker.dart';
  const [old, fresh] = [await load(walker(1, 'old')), await load(walker(2, 'new'))];
  const { game, errors } = await startTestGame({ nodes: [{ name: 'A', script: { file: path } }] as never, scripts: { [path]: await old(path) } as never });
  const node = (): any => game.scene.find('A');
  game.advance(STEP);
  Object.assign(node(), { hits: 3, mood: 'wild' });
  expect(node().tell()).toBe('old 1 3 wild 1 true');
  await game.reloadScripts(async (each) => (await fresh(each)) as never);
  expect(node().tell()).toBe('new 1 3 wild 1 true');
  game.advance(STEP);
  expect(node().tell()).toBe('new 3 3 wild 1 true');
  expect(errors).toEqual([]);
}, 30_000);

const failures: [string, Record<string, string>, string][] = [
  ['a type that does not fit', { 'a.dart': "// Grüße 👋 → here\nclass A extends Node2D {\n  final é = 1;\n  int x = 'a';\n}" }, "scripts/a.dart:4:11: A value of type 'String' can't be assigned to a variable of type 'int'."],
  ['a name that is not there', { 'a.dart': 'class A extends Node2D {\n  void onReady() { nothing(); }\n}' }, "scripts/a.dart:2:20: The method 'nothing' isn't defined for the type 'A'."],
  ['a missing sign', { 'a.dart': 'class A extends Node2D {\n  int x = 1\n}' }, "scripts/a.dart:2:11: Expected ';' after this."],
  ['a file that is not there', { 'a.dart': "import 'b.dart';\nclass A extends Node2D {}" }, 'scripts/a.dart:1:9: There is no file scripts/b.dart in the project'],
  ['a package', { 'a.dart': "import 'package:http/http.dart';" }, "Scripts can import Dart's own libraries, such as \"dart:math\", and files of the project"],
  ['a name that every node has', { 'a.dart': 'class A extends Node2D {\n  double z = 1;\n}' }, 'scripts/a.dart:2:10: Every node has "z" already. To set it, write A() { z = …; }'],
  ['a constructor that needs something', { 'a.dart': 'class A extends Node2D {\n  A(this.x);\n  int x;\n}' }, 'The scene makes A by itself, so its constructor can\'t need "x"'],
  ['a node in the inspector', { 'a.dart': 'class A extends Node2D {\n  @expose Node2D? target;\n}' }, 'Write @Expose(type: .node) String? target; and look for it with find(target!)'],
  ['a setting that is calculated', { 'a.dart': 'int f() => 1;\nclass A extends Node2D {\n  @Expose(max: f()) int a = 1;\n}' }, 'scripts/a.dart:3:'],
  ['Dart below JavaScript below Dart', { 'a.dart': "import 'b.js';\nclass A extends B {}", 'b.js': "import C from './c.dart';\nexport class B extends C {}", 'c.dart': 'class C extends Node2D {}' }, "scripts/a.dart:2:17: A class in Dart can't extend B, because that one extends a class in Dart itself"],
];
test.each(failures)('%s is found', async (_, scripts, message) => {
  const error = await build(Object.fromEntries(Object.entries(scripts).map(([name, text]) => [`scripts/${name}`, text]))).then(() => null, (failure: unknown) => failure as ScriptBuildError);
  expect(error?.message).toContain(message);
}, 30_000);

test('a file can be written in parts, and a script needs no class', async () => {
  const loaded = await load({
    'scripts/whole.dart': "library;\nimport 'values.dart' as values;\npart 'piece.dart';\nclass Whole extends Node2D {\n  int get size => values.size + _more;\n}\n",
    'scripts/piece.dart': "part of 'whole.dart';\nconst _more = 2;\nclass Piece extends Whole {}\n",
    'scripts/values.dart': 'const size = 5;\n',
  });
  const { default: Whole, Piece } = await loaded('scripts/whole.dart');
  expect([new Whole().size, new Piece!().size]).toEqual([7, 7]);
}, 30_000);

test('Dart sees the methods and first values that a class in another language gives to those of its own', async () => {
  const over = (types: string): string => `import Mid from './mid.dart';\nexport default class Top extends Mid {\n  health = 3;\n  speed = 4;\n  who()${types} { return 'top of ' + super.who(); }\n}\n`;
  const files: Record<string, string> = {
    'base.dart': "abstract class Base extends Node2D {\n  int health = 10;\n  @expose double speed = 1;\n  String who() => 'base';\n  void heal() { health += 1; }\n  String tell() => '${who()} $health $speed';\n}\n",
    'mid.dart': "import 'base.dart';\nclass Mid extends Base {\n  @override\n  String who() => 'mid of ${super.who()}';\n}\n",
    'top.js': over(''),
    'top.ts': over(': string'),
    'top.coffee': "import Mid from './mid.dart'\nexport default class Top extends Mid\n  health: 3\n  speed: 4\n  who: -> 'top of ' + super()\n",
  };
  const loaded = await load(files);
  const paths = ['mid.dart', 'top.js', 'top.ts', 'top.coffee'];
  const scripts = Object.fromEntries(await Promise.all(paths.map(async (path) => [path, await loaded(path)])));
  const { game, errors } = await startTestGame({ nodes: paths.map((path) => ({ name: path, script: { file: path, props: path === 'top.ts' ? { speed: 9 } : {} } })) as never, scripts: scripts as never });
  const told = paths.map((path) => {
    const node: any = game.scene.find(path);
    node.heal();
    const first = node.tell();
    node.health = 7;
    return [first, node.tell()];
  });
  expect(told).toEqual([
    ['mid of base 11 1', 'mid of base 7 1'], ['top of mid of base 4 4', 'top of mid of base 7 4'],
    ['top of mid of base 4 9', 'top of mid of base 7 9'], ['top of mid of base 4 4', 'top of mid of base 7 4'],
  ]);
  expect(errors).toEqual([]);
}, 30_000);
