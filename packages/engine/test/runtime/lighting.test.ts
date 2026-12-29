import { describe, expect, test } from 'vitest';
import { Assets, Lighting } from '../../src/incline.ts';
import type { MeshDraw, SpriteDraw } from '../../src/render/types.ts';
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
