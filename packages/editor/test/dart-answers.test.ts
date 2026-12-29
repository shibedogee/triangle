/** What the other languages see of scripts in Dart, and what those see of the others. */
import { readFileSync } from 'node:fs';
import { beforeAll, beforeEach, expect, test } from 'vitest';
import { answers } from '../src/scripts/answers.ts';
import { typeFiles } from '../static-files.ts';

beforeAll(() => {
  answers.start(typeFiles());
  answers.startDart(readFileSync(new URL('../../incline/dart/lib/incline.dart', import.meta.url), 'utf8'));
});
beforeEach(() => { answers.clear(); });

const ORBIT = `/// The ways to go.
enum Way { rings, petals }

/// Goes around in a circle.
class Orbit extends Node2D {
  /// How fast it goes, in turns per second.
  @Expose(min: 0, max: 4)
  double speed = 0.5;

  /** How often it was hit. */
  @expose
  int hits = 0;
  Way way = .rings;
  List<Orbit>? others;
  double _angle = 0;

  int hit([int by = 1]) => hits += by;
  void tell(String what, {int times = 1}) {}
}
`;
const HUNTER = `import { Orbit, Way } from './orbit.dart';

export default class Hunter extends Orbit {
  override onReady(): void {
    this.hit(2);
    this.way = Way.petals;
    this.tell('Hello');
  }
}
`;
const marks = (path: string): string[] => answers.check(path).filter(({ severity }) => severity !== 'info').map(({ message }) => message);
const placesOf = (list: readonly { path: string; from: number; to: number }[], files: Readonly<Record<string, string>>): string[] => list.map(({ path, from, to }) => `${path} ${files[path]!.slice(from, to)} ${from}`);

test('TypeScript and CoffeeScript know the types of a class in Dart', () => {
  answers.update({ 'scripts/orbit.dart': ORBIT, 'scripts/hunter.ts': HUNTER });
  expect(marks('scripts/hunter.ts')).toEqual([]);
  expect(answers.hover('scripts/hunter.ts', HUNTER.indexOf('hit(') + 1)).toMatchObject({ signature: expect.stringContaining('hit(by?: number): number') });
  answers.update({ 'scripts/hunter.ts': HUNTER.replace('hit(2)', "hit('hard')").replace('.petals', '.stars') });
  expect(marks('scripts/hunter.ts')).toEqual(["Argument of type 'string' is not assignable to parameter of type 'number'.", expect.stringContaining("Property 'stars' does not exist")]);

  const coffee = "import { Orbit } from './orbit.dart'\n\nexport default class Comet extends Orbit\n  onReady: ->\n    @";
  answers.update({ 'scripts/comet.coffee': coffee });
  const { list } = answers.complete('scripts/comet.coffee', coffee.length);
  expect(list.map(({ name }) => name)).toEqual(expect.arrayContaining(['speed', 'hits', 'hit', 'way', 'others', 'position']));
  expect(list.map(({ name }) => name)).not.toContain('_angle');
});

test('comments in Dart are the tooltips of the settings, also in a class that extends it', () => {
  answers.update({ 'scripts/orbit.dart': ORBIT, 'scripts/hunter.ts': HUNTER });
  const docs = { speed: 'How fast it goes, in turns per second.', hits: 'How often it was hit.' };
  expect(answers.fieldDocs('scripts/orbit.dart', ['speed', 'hits', 'way'])).toEqual(docs);
  expect(answers.fieldDocs('scripts/hunter.ts', ['speed', 'hits'])).toEqual(docs);
});

test('places lead from the other languages into Dart, and back', () => {
  const files = { 'scripts/orbit.dart': ORBIT, 'scripts/hunter.ts': HUNTER };
  answers.update(files);
  const hit = `scripts/orbit.dart hit ${ORBIT.indexOf('hit([')}`;
  const use = `scripts/hunter.ts hit ${HUNTER.indexOf('hit(2')}`;
  expect(placesOf(answers.definition('scripts/hunter.ts', HUNTER.indexOf('hit(2') + 1), files)).toEqual([hit]);
  for (const [path, at] of [['scripts/orbit.dart', ORBIT.indexOf('hit([') + 1], ['scripts/hunter.ts', HUNTER.indexOf('hit(2') + 1]] as const) expect(placesOf(answers.references(path, at), files).sort()).toEqual([hit, use].sort());
  // The class, and the enum that is a type and a value.
  expect(placesOf(answers.definition('scripts/hunter.ts', HUNTER.indexOf('extends Orbit') + 9), files)).toEqual([`scripts/orbit.dart Orbit ${ORBIT.indexOf('Orbit extends')}`]);
  expect(placesOf(answers.definition('scripts/hunter.ts', HUNTER.indexOf('Way.petals') + 5), files)).toEqual([`scripts/orbit.dart petals ${ORBIT.indexOf('petals')}`]);
});

test('Dart gets the classes, functions and values of the other languages with their types', () => {
  answers.update({
    'scripts/turning.ts': `/** Turns a node. */
export class Turning extends Node2D {
  /** Turns in a second. */
  turns = 0.1;
  seen: string[] = [];
  tell(what: string, times = 1): string { return what.repeat(times); }
}
export default class Wheel extends Turning {}
export const speeds = { slow: 1, fast: 3 };
export function double(value: number): number { return value * 2; }
`,
    'scripts/base.coffee': 'export default class Base extends Node2D\n  #** How big it is.\n  size: 0.5\n  grow: (more) -> @size += more\n',
  });
  const { 'scripts/turning.ts': turning, 'scripts/base.coffee': base } = answers.describeForDart(['scripts/turning.ts', 'scripts/base.coffee']);
  expect(turning!.classes).toEqual([{ name: 'Turning', exported: 'Turning', engine: 'Node2D', isFromDart: false }, { name: 'Wheel', exported: 'default', engine: 'Node2D', isFromDart: false }]);
  for (const part of ['/// Turns a node.', 'class Turning extends Node2D', '  /// Turns in a second.', 'double get turns', 'String tell(String what, [', 'double$(num value)']) expect(turning!.code).toContain(part);
  expect(base!.classes).toEqual([{ name: 'Base', exported: 'default', engine: 'Node2D', isFromDart: false }]);
  for (const part of ['  /// How big it is.', 'grow(dynamic more)']) expect(base!.code).toContain(part);
});

test('a call in Dart is offered the same texts as one in TypeScript', () => {
  answers.update({ 'triangle-names.d.ts': 'interface NodeNames { Player: import("incline").Node2D }\n' });
  const code = 'export default class extends Node2D { onReady() { Input.isDown("';
  // Without an input map there are none. The script that was asked about is gone afterwards.
  expect(answers.texts({ code: `${code}"); } }\n`, at: code.length })).toEqual([]);
  expect(answers.outline('scripts/dart-call.ts')).toEqual([]);
});
