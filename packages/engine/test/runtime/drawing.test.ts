import { describe, expect, test } from 'vitest';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import type { ProjectFile } from '../../src/runtime/files/project-file.ts';
import { STEP, startTestGame } from './fakes.ts';

const images = { 'dot.png': [32, 32], 'sheet.png': [128, 64] } as const;
const start = (nodes: NodeDef[], project: Partial<ProjectFile> = {}) =>
  startTestGame({ nodes, images, project });

/** A node whose sprite can be told from others by its alpha. */
const dot = (alpha: number, more: Partial<NodeDef> = {}): NodeDef => ({
  name: `Dot ${alpha}`,
  sprite: { texture: 'dot.png', alpha },
  ...more,
});

describe('sprites', () => {
  test('have the size of their pixels, or the size in the scene', async () => {
    const { game, renderer } = await start([
      { name: 'A', sprite: { texture: 'sheet.png' } },
      { name: 'B', sprite: { texture: 'sheet.png', frame: { x: 32, y: 0, width: 32, height: 64 } } },
      { name: 'C', sprite: { texture: 'sheet.png', size: [3, 0.5] } },
    ]);
    game.advance(STEP);
    const sizes = () => renderer.lastFrame.sprites.map(({ width, height }) => [width, height]);
    expect(sizes()).toEqual([[4, 2], [1, 2], [3, 0.5]]);
    // The size follows the frame until it is set.
    const { sprite } = game.scene.find('B')!;
    sprite.frame = { x: 0, y: 0, width: 64, height: 32 };
    game.advance(STEP);
    expect(sizes()[1]).toEqual([2, 1]);
    sprite.width = 7;
    sprite.frame = null;
    game.advance(STEP);
    expect(sizes()[1]).toEqual([7, 2]);
  });

  test('pass everything on to the renderer', async () => {
    const { game, renderer } = await start(
      [
        {
          name: 'S',
          position: [1, 2],
          scale: [2, 3],
          sprite: {
            texture: 'dot.png',
            anchor: [0, 1],
            flipX: true,
            flipY: true,
            tint: '#fF8001',
            alpha: 0.5,
          },
        },
      ],
      { display: { background: '#102030' } },
    );
    game.advance(STEP);
    expect(renderer.lastFrame.background).toBe(0x102030);
    expect(renderer.lastFrame.sprites).toEqual([
      {
        texture: renderer.textures[0],
        blend: 'normal',
        normalMap: null,
        frame: null,
        ...{ a: 2, b: 0, c: 0, d: 3, tx: 1, ty: 2 },
        ...{ width: 1, height: 1, anchorX: 0, anchorY: 1 },
        ...{ flipX: true, flipY: true, tint: 0xff8001, alpha: 0.5, z: 0 },
      },
    ]);
  });

  test('a frame outside the image is an error', async () => {
    const frame = { x: 100, y: 0, width: 32, height: 32 };
    await expect(
      start([{ name: 'A', children: [{ name: 'S', sprite: { texture: 'sheet.png', frame } }] }]),
    ).rejects.toThrow(
      'scenes/test.scene: nodes[0].children[0].sprite.frame reaches outside sheet.png, ' +
        'which is 128 x 64 pixels',
    );
  });
});

describe('the order', () => {
  test('is parents before children, and z adds up', async () => {
    const { game, renderer } = await start([
      dot(0.1, { z: 2, children: [dot(0.2, { z: -5, children: [dot(0.3, { z: 1 })] }), dot(0.4)] }),
      dot(0.5),
    ]);
    game.advance(STEP);
    expect(renderer.lastFrame.sprites.map(({ alpha, z }) => [alpha, z])).toEqual([
      [0.1, 2],
      [0.2, -3],
      [0.3, -2],
      [0.4, 2],
      [0.5, 0],
    ]);
  });

  test('a layer replaces the z of the parent', async () => {
    const layers = [
      { name: 'Back', z: -100 },
      { name: 'Front', z: 100 },
    ];
    const { game, renderer } = await start(
      [dot(0.1, { layer: 'Front', z: 1, children: [dot(0.2, { layer: 'Back', z: 3 }), dot(0.3)] })],
      { layers },
    );
    game.advance(STEP);
    expect(renderer.lastFrame.sprites.map(({ z }) => z)).toEqual([101, -97, 101]);
    await expect(start([dot(1, { layer: 'Frnt' })], { layers })).rejects.toThrow(
      'nodes[0].layer "Frnt" is not a layer of the project. Its layers are: Back, Front',
    );
  });

  test('hidden nodes hide those below', async () => {
    const { game, renderer } = await start([
      dot(0.1, { visible: false, children: [dot(0.2)] }),
      dot(0.3),
    ]);
    game.advance(STEP);
    expect(renderer.lastFrame.sprites.map(({ alpha }) => alpha)).toEqual([0.3]);
    game.scene.find('Dot 0.1')!.visible = true;
    game.advance(STEP);
    expect(renderer.lastFrame.sprites).toHaveLength(3);
  });
});

test('the list and its objects are the same from frame to frame', async () => {
  const { game, renderer } = await start([dot(0.1), dot(0.2), dot(0.3)]);
  game.advance(STEP);
  const list = renderer.lastSprites;
  const objects = [...list];
  game.scene.find('Dot 0.1')!.destroy();
  game.advance(STEP);
  game.advance(STEP);
  expect(renderer.lastSprites).toBe(list);
  expect(list).toHaveLength(2);
  expect(list[0]).toBe(objects[0]);
  expect(list[0]?.alpha).toBe(0.2);
});
