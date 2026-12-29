import { describe, expect, test } from 'vitest';
import type { ProjectFile, SceneFile } from 'triangle/files';
import { convertFiles } from '../src/project/convert.ts';
import { decode, encode, PROJECT_FILE } from '../src/project/project.ts';

const project = (...layers: readonly object[]): string => JSON.stringify({ format: 1, name: 'Test', startScene: 'scenes/a.scene', layers });
const scene = (...nodes: readonly object[]): string => JSON.stringify({ format: 1, name: 'A', nodes });

function convert(files: Readonly<Record<string, string>>) {
  const { changed, left, about } = convertFiles(new Map(Object.entries(files).map(([path, text]) => [path, encode(text)])));
  const read = <T>(path: string): T => JSON.parse(decode(changed.get(path)!)) as T;
  return { paths: [...changed.keys()].sort(), left, about, layers: () => read<ProjectFile>(PROJECT_FILE).layers, nodes: () => read<SceneFile>('scenes/a.scene').nodes, read };
}

describe('draw orders with fractions, from before they were whole', () => {
  test('whole ones are left alone', () => {
    const { paths, left, about } = convert({ [PROJECT_FILE]: project({ name: 'Back', z: -5 }), 'scenes/a.scene': scene({ name: 'A', z: 3 }) });
    expect([paths, left, about]).toEqual([[], [], []]);
  });

  test('all of the project grow by the same factor, so everything stays in front of what it was in front of', () => {
    const timeline = { animations: { up: { tracks: [{ property: 'z', keys: [{ time: 0, value: 0.2 }, { time: 1, value: 1 }] }, { property: 'rotation', keys: [{ time: 0, value: 0.3 }] }] } } };
    const { paths, left, about, layers, nodes, read } = convert({
      [PROJECT_FILE]: project({ name: 'Back', z: 0 }, { name: 'World', z: 10, sortBy: 'y' }),
      'scenes/a.scene': scene({ name: 'A', z: 1, opacity: 0.5, children: [{ name: 'Hat', z: 0.5 }, { name: 'Bag' }] }, { name: 'B', prefab: 'prefabs/b.prefab', z: 2 }),
      'prefabs/b.prefab': JSON.stringify({ format: 1, node: { name: 'B', timeline } }),
      'scenes/other.scene': scene({ name: 'Nothing', position: [0.5, 0.5] }),
      'scripts/a.js': 'export default class A extends Node2D { onReady() { this.x = 0.5; } }',
    });
    expect(paths).toEqual(['prefabs/b.prefab', PROJECT_FILE, 'scenes/a.scene']);
    expect([left, about]).toEqual([[], ['grown orders']]);
    // 10 is the smallest that makes 0.5 and 0.2 whole.
    expect(layers()).toEqual([{ name: 'Back', z: 0 }, { name: 'World', z: 100, sortBy: 'y' }]);
    expect(nodes()).toEqual([{ name: 'A', z: 10, opacity: 0.5, children: [{ name: 'Hat', z: 5 }, { name: 'Bag' }] }, { name: 'B', prefab: 'prefabs/b.prefab', z: 20 }]);
    expect(read<any>('prefabs/b.prefab').node.timeline.animations.up.tracks).toEqual([
      { property: 'z', keys: [{ time: 0, value: 2 }, { time: 1, value: 10 }] }, { property: 'rotation', keys: [{ time: 0, value: 0.3 }] },
    ]);
  });

  test('that a drag has written with many digits', () => {
    expect(convert({ 'scenes/a.scene': scene({ name: 'A', z: 0.30000000000000004 }, { name: 'B', z: 1 }) }).nodes().map(({ z }) => z)).toEqual([3, 10]);
  });

  test.each([
    ['a script sets one', { 'scripts/a.ts': 'export default class A extends Node2D {\n  onReady() { this.z = 5; }\n}' }, 0.5],
    ['a script tweens one', { 'scripts/a.coffee': 'export default class A extends Node2D\n  onReady: -> @tween this, z: 5' }, 0.5],
    ['a script in Dart sets one', { 'scripts/a.dart': 'class A extends Node2D {\n  A() { z = 5; }\n}' }, 0.5],
    ['they would get too high', { 'scenes/b.scene': scene({ name: 'Top', z: 20_000 }) }, 0.5],
    ['no factor makes them whole', {}, 0.123456],
  ])('they are rounded if %s, and the ones to look at are listed', (_why, files, z) => {
    const { left, about, nodes } = convert({ 'scenes/a.scene': scene({ name: 'A', children: [{ name: 'Hat', z }] }, { name: 'B', z: 2 }), ...files });
    const now = Math.round(z);
    expect(nodes()).toEqual([{ name: 'A', children: [{ name: 'Hat', z: now }] }, { name: 'B', z: 2 }]);
    expect(left).toEqual([{ path: 'scenes/a.scene', line: 0, text: `the draw order of “Hat” is ${now} now, not ${z}, since it has to be a whole number. See whether it is still in front of the right things` }]);
    expect(about).toEqual(['rounded orders']);
  });

  test('beyond the limits they stop there', () => {
    const { left, nodes } = convert({ 'scenes/a.scene': scene({ name: 'Top', z: 99_999 }) });
    expect(nodes()).toEqual([{ name: 'Top', z: 32_767 }]);
    expect(left[0]!.text).toContain('“Top” is 32767 now, not 99999');
  });

  test('together with elements that were parts of nodes', () => {
    const { about, nodes } = convert({ 'scenes/a.scene': scene({ name: 'Menu', z: 0.5, ui: { kind: 'label', text: 'Hi' } }) });
    expect(nodes()).toEqual([{ name: 'Menu', type: 'Label', text: 'Hi', z: 1 }]);
    expect(about).toEqual(['elements', 'grown orders']);
  });

  test('a file that can’t be read is left for when it is opened', () => {
    expect(convert({ 'scenes/b.scene': '{ "nodes": [', 'scenes/a.scene': scene({ name: 'A', z: 0.5 }) }).paths).toEqual(['scenes/a.scene']);
  });
});
