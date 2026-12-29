import { describe, expect, test } from 'vitest';
import { Assets, Graphics, Node2D } from '../../src/incline.ts';
import type { TextureView } from '../../src/render/types.ts';
import type { CameraTextureDef } from '../../src/runtime/live-texture.ts';
import type { ProjectFile } from '../../src/runtime/files/project-file.ts';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import { readNode } from '../../src/runtime/files/scene-file.ts';
import { Place } from '../../src/runtime/files/check.ts';
import { STEP, startTestGame, type TestSetup } from './fakes.ts';

const start = (nodes: NodeDef[], more: Partial<TestSetup> = {}, project: Partial<ProjectFile> = {}) =>
  startTestGame({
    images: { 'a.png': [32, 32] },
    ...more,
    nodes,
    project: { world: { gravity: [0, 0] }, layers: [{ name: 'Icons', z: 5 }], ...project },
  });

const cameraOn = (texture: CameraTextureDef, more: Partial<NodeDef> = {}): NodeDef => ({ name: texture.name, camera: { texture }, ...more });
const MAP = { name: 'map', width: 64, height: 32 };
const screenWith = (name: string, more: Partial<NodeDef> = {}): NodeDef => ({ name: `Shows ${name}`, sprite: { texture: `camera:${name}` }, ...more });

/** The names of the textures that the last frame drew, by their size. */
const widthsOf = (textures: readonly TextureView[] | undefined): number[] => (textures ?? []).map(({ target }) => target.width);

describe('a camera with a texture', () => {
  test('draws what it sees on it, and the screen keeps its own camera', async () => {
    const { game, renderer } = await start([
      screenWith('map'),
      cameraOn(MAP, { position: [100, 0] }),
      { name: 'Main', position: [3, 0], camera: {} },
    ]);
    game.advance(STEP);
    const { views, textures } = renderer.lastPicture!;
    expect(views[0]!.camera.x).toBe(3);
    expect(textures).toHaveLength(1);
    expect(textures![0]!.view.camera).toMatchObject({ x: 100, width: 2, height: 1 });
    expect(textures![0]!.target).toBe(renderer.targets[0]);
    // The sprite is as large as the texture.
    expect(renderer.lastFrame.sprites[0]).toMatchObject({ width: 2, height: 1, texture: renderer.targets[0] });
  });

  test('is told by its name, its size and its layers, which have to be right', () => {
    const check = (camera: NodeDef['camera']) => () => readNode({ name: 'C', camera } as NodeDef, new Place('n'));
    expect(check({ texture: MAP })).not.toThrow();
    expect(check({ texture: { ...MAP, name: 'a.b' } })).toThrow('camera.texture.name');
    expect(check({ texture: { ...MAP, width: 0 } })).toThrow('camera.texture.width');
    expect(check({ texture: { ...MAP, height: 5000 } })).toThrow('camera.texture.height');
    expect(check({ texture: { ...MAP, fps: -1 } })).toThrow('camera.texture.fps');
  });

  test('shows only its layers', async () => {
    const { game, renderer } = await start([
      { name: 'Tree', sprite: { texture: 'a.png' } },
      { name: 'Icon', sprite: { texture: 'a.png' }, layer: 'Icons' },
      screenWith('map', { layer: 'Icons' }),
      cameraOn(MAP, { camera: { texture: MAP, layers: ['Icons'] } }),
    ]);
    game.advance(STEP);
    expect(renderer.lastFrame.sprites).toHaveLength(3);
    expect(renderer.lastPicture!.textures![0]!.view.items).toHaveLength(2);
    await expect(start([cameraOn(MAP, { camera: { texture: MAP, layers: ['Nope'] } })])).rejects.toThrow('"Nope" is not a layer');
  });

  test('that nobody can see costs nothing, and neither does one that is turned off', async () => {
    const { game, renderer } = await start([cameraOn(MAP), screenWith('map', { visible: false })]);
    game.advance(STEP);
    expect(renderer.lastPicture!.textures).toEqual([]);
    game.scene.find('Shows map')!.visible = true;
    game.advance(STEP);
    expect(renderer.lastPicture!.textures).toHaveLength(1);
    game.scene.find('map')!.enabled = false;
    game.advance(STEP);
    expect(renderer.lastPicture!.textures).toEqual([]);
  });

  test('that is missing is named in the error', async () => {
    await expect(start([cameraOn(MAP), screenWith('mpa')])).rejects.toThrow(/"mpa".*cameras are: map/);
  });

  test('can be in a prefab, and the picture in the scene', async () => {
    const { game, renderer } = await start([screenWith('map'), { name: 'P', prefab: 'cam.prefab' }], { files: { 'cam.prefab': JSON.stringify({ format: 1, node: cameraOn(MAP) }) } });
    game.advance(STEP);
    expect(renderer.lastPicture!.textures).toHaveLength(1);
  });

  test('is shown by the user interface too', async () => {
    const { game, renderer } = await start([cameraOn(MAP), { name: 'I', type: 'Picture', texture: 'camera:map', width: 100, height: 50 }]);
    game.advance(STEP);
    expect(widthsOf(renderer.lastPicture!.textures)).toEqual([64]);
  });
});

describe('how often a texture is drawn', () => {
  /** In which of so many frames it was. */
  const framesOf = async (fps: number | undefined, frames: number, dt = STEP) => {
    const { game, renderer } = await start([screenWith('map'), cameraOn({ ...MAP, ...(fps !== undefined && { fps }) })]);
    return Array.from({ length: frames }, () => {
      game.advance(dt);
      return renderer.lastPicture!.textures!.length;
    });
  };
  const sum = (values: readonly number[]): number => values.reduce((all, value) => all + value, 0);

  test('is each frame, unless it says how often', async () => {
    // The first one is drawn before the first frame, as the picture is.
    expect(await framesOf(undefined, 5)).toEqual([1, 1, 1, 1, 1]);
    expect(await framesOf(20, 7)).toEqual([0, 0, 1, 0, 0, 1, 0]);
    expect(await framesOf(0, 5)).toEqual([0, 0, 0, 0, 0]);
  });

  test('is right on average, also where the frames don\'t fit', async () => {
    expect(sum(await framesOf(10, 144, 1 / 144))).toBeCloseTo(10, 0);
    expect(sum(await framesOf(25, 60))).toBeCloseTo(25, 0);
    expect(sum(await framesOf(60, 60))).toBe(60);
  });

  test('can be changed, and one can be asked for', async () => {
    const { game, renderer } = await start([screenWith('map'), cameraOn({ ...MAP, fps: 0 })]);
    const drawn = () => {
      game.advance(STEP);
      return renderer.lastPicture!.textures!.length;
    };
    expect([drawn(), drawn()]).toEqual([0, 0]);
    const { camera } = game.scene.find('map')!;
    camera.refreshTexture();
    expect([drawn(), drawn()]).toEqual([1, 0]);
    camera.textureFps = null;
    expect([drawn(), drawn()]).toEqual([1, 1]);
  });

  test('begins when it can be seen', async () => {
    const { game, renderer } = await start([screenWith('map', { visible: false }), cameraOn({ ...MAP, fps: 0 })]);
    game.advance(STEP);
    game.scene.find('Shows map')!.visible = true;
    game.advance(STEP);
    expect(renderer.lastPicture!.textures).toHaveLength(1);
  });
});

describe('cameras that see each other', () => {
  test('are drawn in the order in which they need each other', async () => {
    const { game, renderer } = await start([
      screenWith('first'),
      cameraOn({ name: 'first', width: 11, height: 10 }, { position: [100, 0] }),
      screenWith('second', { position: [100, 0] }),
      cameraOn({ name: 'second', width: 12, height: 10 }, { position: [200, 0] }),
    ]);
    game.advance(STEP);
    // What isn't in the picture of a camera needs no texture there.
    expect(renderer.lastPicture!.textures!.map(({ target, seesItself }) => [target.width, seesItself])).toEqual([[12, false], [11, false]]);
    game.scene.find('Shows first')!.position.x = 50;
    game.advance(STEP);
    expect(renderer.lastPicture!.textures).toEqual([]);
  });

  test('that see their own screen are told apart, since they need its last picture', async () => {
    const { game, renderer } = await start([screenWith('map'), cameraOn(MAP)]);
    game.advance(STEP);
    expect(renderer.lastPicture!.textures!.map(({ seesItself }) => seesItself)).toEqual([true]);
  });

  test('in a mirror show the last picture, and never run in circles', async () => {
    const only = (layer: string) => ({ layers: [layer] });
    const project = { layers: [{ name: 'Icons', z: 5 }, { name: 'A', z: 1 }, { name: 'B', z: 2 }] };
    const { game, renderer } = await start([
      screenWith('a', { layer: 'B' }),
      screenWith('b', { layer: 'A' }),
      { name: 'CA', camera: { texture: { name: 'a', width: 11, height: 10 }, ...only('A') } },
      { name: 'CB', camera: { texture: { name: 'b', width: 12, height: 10 }, ...only('B') } },
      { name: 'Main', camera: { layers: ['B'] } },
    ], {}, project);
    game.advance(STEP);
    // "a" shows "b", which shows "a" as it was in the last frame.
    expect(renderer.lastPicture!.textures!.map(({ target, seesItself }) => [target.width, seesItself])).toEqual([[12, false], [11, false]]);
  });
});

describe('from a script', () => {
  test('a camera takes a texture that was made for one, and gives the screen back', async () => {
    let made: unknown;
    class Setup extends Node2D {
      override onReady() {
        made = Graphics.createCameraTexture(48, 48);
      }
    }
    const { game, renderer } = await start([{ name: 'S', script: { file: 's.ts' } }, { name: 'C', position: [5, 0], camera: {} }, { name: 'D', sprite: { texture: 'a.png' } }], { scripts: { 's.ts': Setup } });
    const { camera } = game.scene.find('C')!;
    camera.texture = made as never;
    game.scene.find('D')!.sprite.texture = made as never;
    game.advance(STEP);
    expect(widthsOf(renderer.lastPicture!.textures)).toEqual([48]);
    expect(renderer.lastFrame.camera.x).toBe(0);
    expect(camera.toScreen(5, 0)).toEqual({ x: 24, y: 24 });
    camera.texture = null;
    game.advance(STEP);
    expect(renderer.lastFrame.camera.x).toBe(5);
    expect(() => (camera.texture = Assets.texture('a.png') as never)).toThrow('createCameraTexture');
    expect(() => Graphics.createCameraTexture(5000, 10)).toThrow('4096');
    game.destroy();
    expect(renderer.targets.every(({ destroyed }) => destroyed)).toBe(true);
  });

  test('a shader that shows it counts too', async () => {
    const { planTextures } = await import('../../src/runtime/live-texture.ts');
    const texture = { width: 1, height: 1, destroy() {} };
    const camera = { texture, isDue: () => true, transparent: false } as never;
    const view = { camera: { x: 0, y: 0, width: 1, height: 1, rotation: 0 }, items: [] };
    const effect = { kind: 'shader', enabled: true, values: new Map([['screen', texture]]) };
    const plan = (effects: readonly object[]) => planTextures([{ camera, look: () => view }], { views: [view], effects: effects as never, background: 0 }, 0);
    expect(plan([effect]).textures).toHaveLength(1);
    expect(plan([{ ...effect, enabled: false }]).textures).toHaveLength(0);
  });
});
