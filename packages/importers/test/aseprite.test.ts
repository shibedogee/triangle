import { AsepriteFile, createPixels, TilesetFlags } from 'aseprite-io';
import { readFile, type SheetFile, type TilesetFile } from 'triangle/files';
import { describe, expect, it } from 'vitest';
import { importAseprite } from '../src/index.ts';
import { decodePng, pixelAt } from './decode-png.ts';

type Rgba = readonly [number, number, number, number];
const RED: Rgba = [255, 0, 0, 255];
const GREEN: Rgba = [0, 255, 0, 255];
const BLUE: Rgba = [0, 0, 255, 255];

const plain = (color: Rgba, width = 2, height = 2) =>
  createPixels(Array.from({ length: width * height }, () => color).flat(), width, height, 'rgba');

/** `frames` pictures of 4 by 2 pixels. The first pixel of each has its number as red. */
function movie(frames: number, lengths: (frame: number) => number = () => 100): AsepriteFile {
  const file = new AsepriteFile(4, 2, 'rgba');
  const layer = file.addLayer('Body');
  for (let frame = 0; frame < frames; frame++) {
    file.addFrame(lengths(frame));
    file.setCel(layer, frame, plain([frame + 1, 0, 0, 255], 1, 1));
  }
  return file;
}

const run = async (file: AsepriteFile, old: Record<string, object> = {}) => {
  const { files, main, notes } = await importAseprite(file.write(), {
    path: 'sprites/hero', tiles: 'tiles/',
    read: (path) => (old[path] === undefined ? null : new TextEncoder().encode(JSON.stringify(old[path]))),
  });
  const picture = async (path: string) => decodePng(files.get(path) as Uint8Array<ArrayBuffer>);
  const sheet = files.get('sprites/hero.sheet') as SheetFile | undefined;
  // The engine has to accept it.
  if (sheet !== undefined) readFile('sprites/hero.sheet', 'sheet', JSON.stringify(sheet));
  return { files, main, notes, sheet: sheet!, picture };
};

describe('importAseprite', () => {
  it('makes one image of all frames, and an animation of each tag', async () => {
    const file = movie(6);
    file.addTag('idle', 0, 1);
    file.addTag('walk', 2, 5, 'ping-pong');
    const { main, picture, sheet } = await run(file);
    expect(main).toBe('sprites/hero.png');
    const image = await picture(main);
    expect(sheet.grid).toEqual({ width: 4, height: 2 });
    const columns = image.width / 4;
    for (let frame = 0; frame < 6; frame++) {
      expect(pixelAt(image, (frame % columns) * 4, Math.floor(frame / columns) * 2)).toEqual([frame + 1, 0, 0, 255]);
    }
    expect(sheet.animations).toEqual({ idle: { frames: [0, 1], fps: 10 }, walk: { frames: [2, 3, 4, 5], fps: 10, loop: 'pingPong' } });
  });

  it('keeps how long each frame is shown, which way a tag goes, and how often', async () => {
    const file = movie(3, (frame) => 50 * (frame + 1));
    file.addTag('back', 0, 2, 'reverse');
    file.addTag('twice', 1, 2, 'forward', 2);
    file.addTag('there and back', 0, 2, 'ping-pong', 2);
    file.addTag('twice', 0, 0, 'forward', 1);
    const { sheet } = await run(file);
    expect(sheet.animations).toEqual({
      back: { frames: [2, 1, 0], durations: [0.15, 0.1, 0.05] },
      twice: { frames: [1, 2, 1, 2], durations: [0.1, 0.15, 0.1, 0.15], loop: false },
      'there and back': { frames: [0, 1, 2, 1, 0], durations: [0.05, 0.1, 0.15, 0.1, 0.05], loop: false },
      twice_2: { frames: [0], fps: 20, loop: false },
    });
  });

  it('makes one animation if there are no tags, and only an image if there is one frame', async () => {
    expect((await run(movie(3))).sheet.animations).toEqual({ default: { frames: [0, 1, 2], fps: 10 } });
    expect([...(await run(movie(1))).files.keys()]).toEqual(['sprites/hero.png']);
  });

  it('leaves out hidden layers and guides, and mixes the others', async () => {
    const file = new AsepriteFile(2, 2, 'rgba');
    file.addFrame();
    const back = file.addLayer('Back');
    const hidden = file.addGroup('Sketch', { visible: false });
    file.setCel(back, 0, plain(RED));
    file.setCel(file.addLayer('Lines', { parent: hidden }), 0, plain(GREEN));
    file.setCel(file.addLayer('Photo', { referenceLayer: true }), 0, plain(GREEN));
    file.setCel(file.addLayer('Shade', { blendMode: 'multiply', opacity: 128 }), 0, plain([0, 0, 0, 255], 1, 2));
    const image = await (await run(file)).picture('sprites/hero.png');
    expect(pixelAt(image, 1, 0)).toEqual(RED);
    expect(pixelAt(image, 0, 0)).toEqual([127, 0, 0, 255]);
  });

  it('puts cels in the order of their z-index', async () => {
    const file = new AsepriteFile(2, 2, 'rgba');
    file.addFrame();
    const [one, two] = [file.addLayer('One'), file.addLayer('Two')];
    file.setCel(one, 0, plain(RED), { zIndex: 1 });
    file.setCel(two, 0, plain(BLUE));
    expect(pixelAt(await (await run(file)).picture('sprites/hero.png'), 0, 0)).toEqual(RED);
  });

  it('reads indexed colors, also with a second palette for old programs', async () => {
    const file = new AsepriteFile(2, 1, 'indexed');
    file.addFrame();
    file.setPalette([{ r: 0, g: 0, b: 0, a: 255 }, { r: 10, g: 20, b: 30, a: 83 }]);
    file.setCel(file.addLayer('Glass'), 0, createPixels([1, 0], 2, 1, 'indexed'));
    const { files } = await importAseprite(withOldPalette(file.write()), { path: 'glass', tiles: '' });
    const image = await decodePng(files.get('glass.png') as Uint8Array<ArrayBuffer>);
    expect(pixelAt(image, 0, 0)).toEqual([10, 20, 30, 83]);
    expect(pixelAt(image, 1, 0)).toEqual([0, 0, 0, 0]);
  });

  it('makes a normal map of the layers for it, which are left out of the picture', async () => {
    const file = new AsepriteFile(2, 2, 'rgba');
    file.addFrame();
    file.setCel(file.addLayer('Body'), 0, plain(RED));
    const group = file.addGroup('Normal map', { visible: false });
    file.setCel(file.addLayer('Flat', { parent: group }), 0, plain([128, 128, 255, 255]));
    file.setCel(file.addLayer('Trial', { parent: group, visible: false }), 0, plain(GREEN));
    const { picture } = await run(file);
    expect(pixelAt(await picture('sprites/hero.png'), 0, 0)).toEqual(RED);
    expect(pixelAt(await picture('sprites/hero_n.png'), 0, 0)).toEqual([128, 128, 255, 255]);
  });

  it('turns slices into parts, with the corners and the pivot', async () => {
    const file = movie(2);
    const key = { x: 1, y: 0, width: 3, height: 2 };
    file.addSlice({ name: 'panel', hasNinePatch: true, hasPivot: true, keys: [{ ...key, frame: 1, ninePatch: { centerX: 1, centerY: 0, centerWidth: 1, centerHeight: 1 }, pivot: { x: 3, y: 1 } }] });
    file.addSlice({ name: 'edge', hasNinePatch: false, hasPivot: false, keys: [{ frame: 0, x: 3, y: 1, width: 5, height: 5 }] });
    file.addSlice({ name: 'gone', hasNinePatch: false, hasPivot: false, keys: [{ frame: 0, x: 9, y: 9, width: 5, height: 5 }] });
    const { sheet, picture } = await run(file);
    // The second frame is below the first or beside it, whichever makes the smaller image.
    const { width } = await picture('sprites/hero.png');
    const [left, top] = width > 4 ? [4, 0] : [0, 2];
    expect(sheet.slices).toEqual({
      panel: { x: left! + 1, y: top, width: 3, height: 2, edges: { left: 1, top: 0, right: 1, bottom: 1 }, anchor: [1, 0.5] },
      edge: { x: 3, y: 1, width: 1, height: 1 },
    });
  });

  it('keeps what was added in Triangle when it is imported again', async () => {
    const file = movie(3);
    file.addTag('walk', 0, 1);
    const old = {
      format: 1, grid: { width: 9, height: 9 }, slices: { head: { x: 0, y: 0, width: 1, height: 1 } },
      animations: {
        walk: { frames: [0, 1, 2], fps: 5, loop: false, events: [{ frame: 1, play: 'sounds/step.wav' }, { frame: 2, call: 'land' }] },
        blink: { frames: [2, 'head'], fps: 3 },
        lost: { frames: [7] },
      },
    };
    const { sheet } = await run(file, { 'sprites/hero.sheet': old });
    expect(sheet).toEqual({
      format: 1, grid: { width: 4, height: 2 }, slices: old.slices,
      animations: { walk: { frames: [0, 1], fps: 10, loop: false, events: [{ frame: 1, play: 'sounds/step.wav' }] }, blink: old.animations.blink },
    });
  });

  it('draws tilemaps, and makes a tileset of their tiles', async () => {
    const file = new AsepriteFile(4, 2, 'rgba');
    file.addFrame();
    const corner = [...RED, ...BLUE, ...BLUE, ...BLUE];
    const index = file.addTileset({
      id: 0, flags: TilesetFlags.EmbeddedTiles | TilesetFlags.EmptyTileIsZero, name: 'ground', tileCount: 2, tileWidth: 2, tileHeight: 2, baseIndex: 1,
      data: { type: 'embedded', pixels: Uint8Array.from([...new Array<number>(16).fill(0), ...corner]) },
      tileUserData: [undefined, { text: 'grass', properties: [{ key: 0, entries: [['slippery', { type: 'bool', value: true }]] }] }],
    });
    const layer = file.addTilemapLayer('Map', index);
    // The second one is mirrored left to right.
    file.setTilemapCel(layer, 0, [1, 1 | 0x20000000], 2, 1);
    const old = { format: 1, image: 'x.png', grid: { width: 1, height: 1 }, normalMap: 'ground_n.png', tiles: { 1: { solid: true, properties: { old: 1 } } } };
    const { files, picture } = await run(file, { 'tiles/hero_ground.tileset': old });
    const image = await picture('sprites/hero.png');
    expect([pixelAt(image, 0, 0), pixelAt(image, 1, 0), pixelAt(image, 2, 0), pixelAt(image, 3, 0)]).toEqual([RED, BLUE, BLUE, RED]);
    const tileset = files.get('tiles/hero_ground.tileset') as TilesetFile;
    readFile('tiles/hero_ground.tileset', 'json', JSON.stringify(tileset));
    expect(tileset).toEqual({
      format: 1, image: 'hero_ground.png', normalMap: 'ground_n.png', grid: { width: 2, height: 2 },
      tiles: { 1: { solid: true, properties: { text: 'grass', slippery: true } } },
    });
  });

  it('says what is wrong with other files', async () => {
    await expect(importAseprite(Uint8Array.from([1, 2, 3]), { path: 'a', tiles: '' })).rejects.toThrow(/Aseprite's format can't be read/);
  });
});

/** Adds the chunk that Aseprite 1.1 to 1.3.4 writes after the palette, whose colors are all solid. */
function withOldPalette(data: Uint8Array): Uint8Array {
  const colors = [1, 0, 0, 2, 0, 0, 0, 10, 20, 30];
  const chunk = Uint8Array.from([colors.length + 6, 0, 0, 0, 4, 0, ...colors]);
  const all = Uint8Array.from([...data, ...chunk]);
  const view = new DataView(all.buffer);
  view.setUint32(0, all.length, true);
  view.setUint32(128, view.getUint32(128, true) + chunk.length, true);
  view.setUint16(134, view.getUint16(134, true) + 1, true);
  if (view.getUint32(140, true) > 0) view.setUint32(140, view.getUint32(140, true) + 1, true);
  return all;
}
