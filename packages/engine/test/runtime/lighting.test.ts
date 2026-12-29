import { describe, expect, test } from 'vitest';
import { Assets, Lighting } from '../../src/incline.ts';
import type { LightDraw, MeshDraw, SpriteDraw } from '../../src/render/types.ts';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import { startTestGame } from './fakes.ts';

const images = { 'wall.png': [32, 32], 'wall_n.png': [32, 32], 'other_n.png': [16, 16] } as const;

async function start() {
  const result = await startTestGame({
    nodes: [
      { name: 'Wall', sprite: { texture: 'wall.png', normalMap: 'wall_n.png' } },
      { name: 'Frame', sprite: { texture: 'wall.png', normalMap: 'wall_n.png', fit: 'tile', size: [3, 3] } },
      { name: 'Plain', sprite: { texture: 'wall.png', fit: 'tile' } },
      { name: 'Lamp', position: [1, 1], light: { radius: 4, height: 2 } },
    ],
    images,
  });
  await Assets.load(['other_n.png']);
  Lighting.enabled = true;
  const look = () => {
    result.game.advance(1 / 60);
    const { items, light } = result.renderer.lastPicture!.views[0]!;
    return { items: items as readonly (SpriteDraw | MeshDraw)[], lights: light!.lights };
  };
  return { ...result, look };
}

describe('lights and normal maps', () => {
  test('a sprite is drawn with its normal map, however it fills its size', async () => {
    const { game, look } = await start();
    const map = Assets.texture('wall_n.png');
    expect(look().items.map(({ normalMap }) => normalMap ?? null)).toEqual([map, map, null]);
    const other = Assets.texture('other_n.png');
    game.scene.find('Wall')!.sprite.normalMap = null;
    game.scene.find('Frame')!.sprite.normalMap = null;
    game.scene.find('Plain')!.sprite.normalMap = other;
    expect(look().items.map(({ normalMap }) => normalMap ?? null)).toEqual([null, null, other]);
  });

  test('the height of a light counts in parts of its radius', async () => {
    const { game, look } = await start();
    expect(look().lights.map(({ distance }) => distance)).toEqual([0.5]);
    const { light } = game.scene.find('Lamp')!;
    light.height = 1;
    light.radius = 10;
    expect(look().lights.map(({ distance }) => distance)).toEqual([0.1]);
    light.height = -3;
    expect(look().lights.map(({ distance }) => distance)).toEqual([0]);
  });
});

/** Whether light gets to a place in the world. */
function isLit({ lights }: LightDraw, x: number, y: number): boolean {
  return lights.some((light) => {
    const { mesh, tx, ty } = light as MeshDraw;
    const at = (corner: number): [number, number] => [mesh.positions[2 * corner]! + tx - x, mesh.positions[2 * corner + 1]! + ty - y];
    for (let index = 0; index < mesh.indexCount; index += 3) {
      const [a, b, c] = [0, 1, 2].map((corner) => at(mesh.indices[index + corner]!)) as [[number, number], [number, number], [number, number]];
      const sides = [[a, b], [b, c], [c, a]].map(([one, other]) => one![0] * other![1] - one![1] * other![0]);
      if (sides.every((side) => side >= 0) || sides.every((side) => side <= 0)) return true;
    }
    return false;
  });
}

describe('directional lights', () => {
  const DOWN = Math.PI / 2;

  async function shine(nodes: readonly NodeDef[]) {
    const result = await startTestGame({ nodes });
    Lighting.enabled = true;
    const look = () => {
      result.game.advance(1 / 60);
      return result.renderer.lastPicture!.views.map(({ light }) => light!);
    };
    return { ...result, look };
  }
  const box = (name: string, position: [number, number], size: number): NodeDef => ({
    name, position, occluder: { points: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => [x! * size / 2, y! * size / 2]) },
  });
  const corners = [[0, 0], [-19, -11], [19, -11], [19, 11], [-19, 11]] as const;

  test('shine on the whole view, wherever the node is', async () => {
    const { game, look } = await shine([{ name: 'Sun', position: [900, -70], light: { kind: 'directional', radius: 1 } }]);
    expect(corners.map(([x, y]) => isLit(look()[0]!, x, y))).toEqual(corners.map(() => true));
    game.scene.find('Sun')!.light.intensity = 0;
    expect(look()[0]!.lights).toEqual([]);
  });

  test('come from the same side everywhere, as steep as their height says', async () => {
    const { game, look } = await shine([{ name: 'Sun', rotation: DOWN, light: { kind: 'directional', height: 2 } }]);
    const comesFrom = () => {
      const { mesh, distance } = look()[0]!.lights[0] as MeshDraw & { distance: number };
      const uvs = Array.from({ length: mesh.vertexCount }, (_, corner) => [mesh.uvs[2 * corner]!, mesh.uvs[2 * corner + 1]!]);
      expect(new Set(uvs.map(String)).size).toBe(1);
      expect(mesh.texture).toBeNull();
      return { x: 1 - 2 * uvs[0]![0]!, y: 1 - 2 * uvs[0]![1]!, distance };
    };
    let from = comesFrom();
    expect([from.x, from.y, from.distance]).toEqual([expect.closeTo(0), expect.closeTo(-1), 2]);
    game.scene.find('Sun')!.rotation = 0;
    from = comesFrom();
    expect([from.x, from.y]).toEqual([expect.closeTo(-1), expect.closeTo(0)]);
  });

  test('cast shadows that are as wide as what is in the way and go on without end', async () => {
    const { game, look } = await shine([
      { name: 'Sun', rotation: DOWN, light: { kind: 'directional', shadows: true } },
      box('Box', [2, -3], 2),
      // Far above the view, and beside it.
      box('Cloud', [-6, -200], 4),
      box('Wall', [500, 0], 4),
    ]);
    const lit = (): boolean[] => {
      const [light] = look();
      return [[2, -5], [2, -3], [2, 0], [2, 10], [0.9, 0], [3.1, 0], [-6, 0], [-3.9, 0], [-8.1, 0]].map(([x, y]) => isLit(light!, x!, y!));
    };
    // The box itself is lit, as with other lights.
    expect(lit()).toEqual([true, true, false, false, true, true, false, true, true]);
    game.scene.find('Box')!.occluder.enabled = false;
    expect(lit()).toEqual([true, true, true, true, true, true, false, true, true]);
    game.scene.find('Sun')!.light.shadows = false;
    expect(lit().every(Boolean)).toBe(true);
  });

  test('come in at an angle', async () => {
    const { look } = await shine([
      { name: 'Sun', rotation: Math.PI / 4, light: { kind: 'directional', shadows: true } },
      box('Box', [0, 0], 2),
    ]);
    const [light] = look();
    expect(isLit(light!, 3, 2.9)).toBe(false);
    expect(isLit(light!, -3, -2.9)).toBe(true);
    expect(isLit(light!, 3, 0)).toBe(true);
    expect(isLit(light!, 0, 3)).toBe(true);
  });

  test('shine on what each camera sees', async () => {
    const { game, look } = await shine([
      { name: 'Sun', light: { kind: 'directional' } },
      { name: 'Left', camera: {} },
      { name: 'Right', position: [300, 0], camera: {} },
    ]);
    game.scene.find('Left')!.camera.makeCurrent();
    game.scene.find('Right')!.camera.split = true;
    const [left, right] = look();
    expect([isLit(left!, 0, 0), isLit(left!, 300, 0)]).toEqual([true, false]);
    expect([isLit(right!, 0, 0), isLit(right!, 300, 0)]).toEqual([false, true]);
  });
});
