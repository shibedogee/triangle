import { describe, expect, test } from 'vitest';
import { formatJson } from '../src/project/format.ts';
import { useInstead } from '../src/project/instead.ts';
import { decode, encode, OpenProject, PROJECT_FILE } from '../src/project/project.ts';
import type { Bytes, FileStore } from '../src/project/store.ts';

const json = (value: unknown): string => formatJson(value);
const PROJECT = json({ format: 1, name: 'Test', startScene: 'scenes/a.scene', display: { width: 640, height: 360 }, audio: { clips: { 'sounds/coin.wav': {} } } });
const sceneWith = (...nodes: object[]): string => json({ format: 1, name: 'A', nodes });

async function open(files: Readonly<Record<string, string>>): Promise<{ project: OpenProject; stored: (path: string) => string | null; json: (path: string) => any }> {
  const kept = new Map<string, Bytes>(Object.entries({ [PROJECT_FILE]: PROJECT, 'scenes/a.scene': sceneWith(), ...files }).map(([path, text]) => [path, encode(text)]));
  const store: FileStore = {
    readAll: async () => new Map(kept),
    read: async (path) => kept.get(path) ?? null,
    writeAll: async (some) => some.forEach((data, path) => void kept.set(path, data)),
    remove: async (path) => void kept.delete(path),
  };
  const project = await OpenProject.open({ id: 'x', name: 'Test', kind: 'browser', opened: 0, renderer: 'auto' }, store);
  const stored = (path: string): string | null => (kept.has(path) ? decode(kept.get(path)!) : null);
  return { project, stored, json: (path) => JSON.parse(stored(path)!) };
}

const TILES = {
  'sprites/ground.png': 'image', 'sprites/ground_n.png': 'image',
  'tiles/ground.tileset': json({ format: 1, image: '../sprites/ground.png', normalMap: '../sprites/ground_n.png', grid: { width: 16, height: 16 } }),
  'tiles/level.tilemap': json({ format: 1, tileset: 'ground.tileset', chunks: [{ column: 0, row: 0, width: 2, cells: [1, 2] }] }),
  'scenes/a.scene': sceneWith({ name: 'Ground', tilemap: { map: 'tiles/level.tilemap' } }),
};
// As the program Tiled writes them, which puts a backslash before each slash.
const TILED = {
  'sprites/ground.png': 'image', 'sprites/ground_n.png': 'image',
  'maps/ground.tsj': '{ "tiledversion": "1.11", "type": "tileset", "image": "..\\/sprites\\/ground.png", "tilewidth": 16, "tileheight": 16, "properties": [{ "name": "normalMap", "type": "file", "value": "..\\/sprites\\/ground_n.png" }] }',
  'maps/level.tmj': '{ "tiledversion": "1.11", "type": "map", "layers": [{ "type": "tilelayer", "data": [1, 2] }], "tilesets": [{ "firstgid": 1, "source": "ground.tsj" }, { "firstgid": 9, "image": "..\\/sprites\\/ground.png" }] }',
};

describe('a file that others name from their own folder on', () => {
  test('is known to be used', async () => {
    const { project } = await open({ ...TILES, ...TILED });
    expect(project.usersOf('sprites/ground.png')).toEqual(['maps/ground.tsj', 'maps/level.tmj', 'tiles/ground.tileset']);
    expect(project.usersOf('sprites/ground_n.png')).toEqual(['maps/ground.tsj', 'tiles/ground.tileset']);
    expect(project.usersOf('tiles/ground.tileset')).toEqual(['tiles/level.tilemap']);
    expect(project.usersOf('maps/ground.tsj')).toEqual(['maps/level.tmj']);
    expect(project.usersOf('tiles/level.tilemap')).toEqual(['scenes/a.scene']);
  });

  test('keeps its users when it is renamed or moved', async () => {
    const { project, json: read } = await open({ ...TILES, ...TILED });
    expect((await project.rename('sprites/ground.png', 'sprites/forest/floor.png')).changed).toEqual(['maps/ground.tsj', 'maps/level.tmj', 'tiles/ground.tileset']);
    await project.rename('tiles/ground.tileset', 'sets/floor.tileset');
    expect(read('sets/floor.tileset')).toMatchObject({ image: '../sprites/forest/floor.png', normalMap: '../sprites/ground_n.png' });
    expect(read('tiles/level.tilemap').tileset).toBe('../sets/floor.tileset');
    expect(read('maps/ground.tsj').image).toBe('../sprites/forest/floor.png');
    expect(read('maps/level.tmj').tilesets).toMatchObject([{ source: 'ground.tsj' }, { image: '../sprites/forest/floor.png' }]);
    await project.rename('sprites/ground_n.png', 'n.png');
    expect(read('sets/floor.tileset').normalMap).toBe('../n.png');
    expect(read('maps/ground.tsj').properties[0].value).toBe('../n.png');
  });

  test('is still found after the file that names it has moved', async () => {
    const { project, json: read } = await open(TILES);
    await project.rename('tiles/level.tilemap', 'worlds/one/level.tilemap');
    expect(read('worlds/one/level.tilemap').tileset).toBe('../../tiles/ground.tileset');
    expect(read('scenes/a.scene').nodes[0].tilemap.map).toBe('worlds/one/level.tilemap');
    // Its name alone says nothing about folders, so it stays as it is.
    await project.rename('worlds/one/level.tilemap', 'tiles/again.tilemap');
    expect(read('tiles/again.tilemap').tileset).toBe('ground.tileset');
  });

  test('is the image of a bitmap font', async () => {
    const font = 'info face="Pixel"\ncommon lineHeight=8\npage id=0 file="pixel.png"\nchar id=65 x=0 y=0 width=8 height=8 xadvance=8\n';
    const { project, stored } = await open({ 'fonts/pixel.fnt': font, 'fonts/pixel.png': 'image' });
    expect(project.usersOf('fonts/pixel.png')).toEqual(['fonts/pixel.fnt']);
    await project.rename('fonts/pixel.png', 'sprites/letters.png');
    expect(stored('fonts/pixel.fnt')).toBe(font.replace('pixel.png', '../sprites/letters.png'));
    await project.rename('fonts/pixel.fnt', 'pixel.fnt');
    expect(stored('pixel.fnt')).toBe(font.replace('pixel.png', 'sprites/letters.png'));
  });
});

describe('scripts', () => {
  const SCRIPTS = {
    'scripts/turning.ts': 'export class Turning extends Node2D {}\n',
    'scripts/wheel.ts': "import { Turning } from './turning.ts';\nexport default class Wheel extends Turning {}\n",
    'scripts/lamp.js': 'import { Turning } from "./turning";\nexport default class Lamp extends Turning {}\n',
    'scripts/fountain.coffee': "import { Turning } from './turning.ts'\nexport default class Fountain extends Turning\n",
    'scripts/moons.dart': "import 'dart:math';\nimport 'turning.ts' as base;\nclass Moons extends base.Turning {}\n",
    'scripts/coin.ts': "export default class Coin extends Node2D {\n  onReady() { Audio.play('coin.wav'); }\n}\n",
    'sounds/coin.wav': 'sound',
  };

  test('are found and changed where they import each other', async () => {
    const { project, stored } = await open(SCRIPTS);
    expect(project.usersOf('scripts/turning.ts')).toEqual(['scripts/fountain.coffee', 'scripts/lamp.js', 'scripts/moons.dart', 'scripts/wheel.ts']);
    // One of them is open, with a change that isn't saved yet.
    const wheel = project.textDoc('scripts/wheel.ts');
    wheel.value.value += '// typed\n';
    const { changed, named } = await project.rename('scripts/turning.ts', 'scripts/base/spinning.ts');
    expect([changed, named]).toEqual([['scripts/fountain.coffee', 'scripts/lamp.js', 'scripts/moons.dart', 'scripts/wheel.ts'], []]);
    expect(stored('scripts/lamp.js')).toContain('from "./base/spinning";');
    expect(stored('scripts/fountain.coffee')).toContain("from './base/spinning.ts'\n");
    expect(stored('scripts/wheel.ts')).toBe("import { Turning } from './base/spinning.ts';\nexport default class Wheel extends Turning {}\n");
    expect([wheel.value.value, wheel.dirty.value]).toEqual([`${stored('scripts/wheel.ts')}// typed\n`, true]);
    expect(stored('scripts/moons.dart')).toMatch(/^import 'dart:math';\nimport 'base\/spinning\.ts' as base;\n/);
    await project.rename('scripts/moons.dart', 'moons.dart');
    expect(stored('moons.dart')).toContain("import 'scripts/base/spinning.ts' as base;");
    await project.rename('scripts/lamp.js', 'lamp.js');
    expect(stored('lamp.js')).toContain('from "./scripts/base/spinning";');
  });

  test('that name a file in their code are left as they are, and listed', async () => {
    const { project, stored } = await open(SCRIPTS);
    expect(project.usersOf('sounds/coin.wav')).toEqual(['scripts/coin.ts']);
    const { changed, named } = await project.rename('sounds/coin.wav', 'sounds/ping.wav');
    expect([changed, named]).toEqual([[PROJECT_FILE], ['scripts/coin.ts']]);
    expect(stored('scripts/coin.ts')).toBe(SCRIPTS['scripts/coin.ts']);
  });

  test('that have the whole path of a file in their code get the new one', async () => {
    const { project, stored } = await open({
      'sounds/coin.wav': 'sound', 'sounds/ring.wav': 'sound', 'hero.png': 'image',
      'scripts/a.ts': "// Plays sounds/coin.wav.\nAudio.play('sounds/coin.wav');\nAudio.play(`res://sounds/coin.wav`);\nAudio.play('more/sounds/coin.wav');\nAudio.play('sounds/coin.wav.old');\n",
      'scripts/b.coffee': "Audio.play 'sounds/ring.wav'\n",
      'scripts/c.dart': "import 'sounds/coin.wav' as other;\nfinal name = 'sounds/coin.wav';\n",
      'scripts/d.js': "Assets.texture('hero.png'); // A hero.png\n",
    });
    const coffee = project.textDoc('scripts/b.coffee');
    coffee.value.value += '# typed\n';
    // The new path ends with the old one.
    const { changed, named } = await project.rename('sounds/coin.wav', 'all/sounds/coin.wav');
    expect([changed, named]).toEqual([['scripts/a.ts', 'scripts/c.dart', PROJECT_FILE], []]);
    expect(stored('scripts/a.ts')).toBe("// Plays all/sounds/coin.wav.\nAudio.play('all/sounds/coin.wav');\nAudio.play(`res://all/sounds/coin.wav`);\nAudio.play('more/sounds/coin.wav');\nAudio.play('sounds/coin.wav.old');\n");
    // What a script in Dart imports starts at its own folder.
    expect(stored('scripts/c.dart')).toBe("import 'sounds/coin.wav' as other;\nfinal name = 'all/sounds/coin.wav';\n");
    await project.rename('sounds/ring.wav', 'ring.wav');
    expect([coffee.value.value, coffee.dirty.value]).toEqual(["Audio.play 'ring.wav'\n# typed\n", true]);
    // At the top, a name in quotes is the whole path, so nothing is left to ask for, even with a new name.
    expect(await project.rename('hero.png', 'art/knight.png')).toEqual({ changed: ['scripts/d.js'], named: [] });
    expect(stored('scripts/d.js')).toBe("Assets.texture('art/knight.png'); // A hero.png\n");
  });

  test('that name a file without its folder still find it after it has moved', async () => {
    const { project, stored } = await open(SCRIPTS);
    expect(await project.rename('sounds/coin.wav', 'sounds/music/coin.wav')).toEqual({ changed: [PROJECT_FILE], named: [] });
    expect(stored('scripts/coin.ts')).toBe(SCRIPTS['scripts/coin.ts']);
  });
});

describe('several files at once', () => {
  test('keep what they say of each other, and all else follows them', async () => {
    const { project, stored, json: read } = await open({ ...TILES, 'scripts/a.ts': "Assets.load('tiles/level.tilemap');\n" });
    const { changed, named } = await project.move(new Map([['tiles/level.tilemap', 'maps/one/level.tilemap'], ['tiles/ground.tileset', 'maps/one/ground.tileset']]));
    expect([changed, named]).toEqual([['scenes/a.scene', 'scripts/a.ts'], []]);
    expect(read('maps/one/level.tilemap').tileset).toBe('ground.tileset');
    expect(read('maps/one/ground.tileset').image).toBe('../../sprites/ground.png');
    expect(stored('scripts/a.ts')).toBe("Assets.load('maps/one/level.tilemap');\n");
  });

  test('stay where they are if one of them has no place', async () => {
    const { project } = await open({ 'a/one.png': '1', 'a/two.png': '2', 'b/two.png': '3' });
    const before = project.paths.peek();
    await expect(project.move(new Map([['a/one.png', 'b/one.png'], ['a/two.png', 'b/two.png']]))).rejects.toThrow('There is a file b/two.png already');
    expect(project.paths.peek()).toEqual(before);
  });
});

describe('another file in place of one', () => {
  test('is named wherever the first one was, also if its path ends the same', async () => {
    const { project, stored } = await open({ 'scripts/a.ts': "Audio.play('coin.wav');\nAudio.play('sounds/coin.wav');\n", 'all/sounds/coin.wav': 'sound' });
    useInstead(project, 'sounds/coin.wav', 'all/sounds/coin.wav', ['script']);
    await project.save();
    expect(stored('scripts/a.ts')).toBe("Audio.play('coin.wav');\nAudio.play('all/sounds/coin.wav');\n");
  });
});

describe('undo after renaming', () => {
  const SPRITE = { 'sprites/hero.png': 'image', 'sprites/hero.sheet': json({ format: 1 }), 'scenes/a.scene': sceneWith({ name: 'Hero', sprite: { texture: 'sprites/hero.png' } }, { name: 'Twin', sprite: { texture: 'res://sprites/hero.png' } }) };

  test('goes on with what was done before, and never back to the old name', async () => {
    const { project, json: read } = await open(SPRITE);
    const doc = project.scene('scenes/a.scene');
    const model = doc.value.peek();
    project.history.change(doc, 'Delete', { ...model, nodes: model.nodes.slice(1) });
    await project.rename('sprites/hero.png', 'sprites/knight.png');
    // The name is saved at once, like the file. Deleting the node isn't saved yet.
    expect(read('scenes/a.scene').nodes.map(({ sprite }: any) => sprite.texture)).toEqual(['sprites/knight.png', 'sprites/knight.png']);
    expect(doc.value.peek().nodes.map(({ def }) => def.sprite!.texture)).toEqual(['sprites/knight.png']);
    expect(doc.dirty.peek()).toBe(true);
    expect(project.history.undo()).toBe('Delete');
    expect(doc.value.peek().nodes.map(({ def }) => def.sprite!.texture)).toEqual(['sprites/knight.png', 'sprites/knight.png']);
    expect(project.history.canUndo).toBe(false);
  });

  test('works in a scene that was renamed itself', async () => {
    const { project, stored, json: read } = await open(SPRITE);
    const doc = project.scene('scenes/a.scene');
    project.history.change(doc, 'Darken', { ...doc.value.peek(), ambient: '#000000' });
    await project.rename('scenes/a.scene', 'scenes/b.scene');
    expect(project.scene('scenes/b.scene')).toBe(doc);
    expect(project.settings.value.peek().startScene).toBe('scenes/b.scene');
    expect([stored('scenes/a.scene'), read('scenes/b.scene').lighting]).toEqual([null, undefined]);
    await project.save();
    expect(read('scenes/b.scene').lighting).toEqual({ ambient: '#000000' });
    expect(project.history.undo()).toBe('Darken');
    expect(doc.value.peek().ambient).toBeNull();
  });

  test('the parts of an image go with it, or nothing is renamed', async () => {
    const { project } = await open({ ...SPRITE, 'sprites/old.sheet': json({ format: 1 }) });
    await expect(project.rename('sprites/hero.png', 'sprites/old.png')).rejects.toThrow('sprites/old.sheet');
    expect(project.has('sprites/hero.png')).toBe(true);
    await project.rename('sprites/hero.png', 'knight.png');
    expect(project.paths.peek()).toEqual(['scenes/a.scene', 'sprites/old.sheet', 'knight.png', 'knight.sheet', PROJECT_FILE]);
  });
});
