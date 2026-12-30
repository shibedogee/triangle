import { describe, expect, test } from 'vitest';
import type { TextureSource } from '../../src/render/types.ts';
import { startTestGame } from './fakes.ts';

const sprite = (texture: string) => ({ name: texture.replace(/^.*\//, ''), sprite: { texture } });
const packed = {
  'art/a.png': { file: 'atlases/1.webp', area: [0, 0, 8, 4] },
  'art/b.png': { file: 'atlases/1.webp', area: [8, 0, 16, 16] },
  'art/large.png': { file: 'art/large.webp' },
} as const;

describe('pictures that an export has put into other files', () => {
  const start = async () => {
    const cuts: unknown[] = [];
    const closed: number[] = [];
    let opened = 0;
    const result = await startTestGame({
      nodes: [sprite('art/a.png'), sprite('b.png'), sprite('art/large.png'), sprite('art/plain.png')],
      project: { packed, files: ['art/a.png', 'art/b.png', 'art/large.png', 'art/plain.png', 'art/b.sheet', 'scenes/test.scene'] },
      files: { 'atlases/1.webp': '[24,16]', 'art/large.webp': '[900,900]', 'art/plain.png': '[5,5]', 'art/b.sheet': '{"format":1,"slices":{"half":{"x":0,"y":0,"width":8,"height":16}}}' },
      platform: {
        decodeImage: async (blob: Blob) => {
          const [width, height] = JSON.parse(await blob.text()) as [number, number];
          const id = opened++;
          return { width, height, id, close: () => closed.push(id) } as unknown as TextureSource;
        },
        cutImage: async (picture: TextureSource, area: readonly [number, number, number, number]) => {
          cuts.push([(picture as unknown as { id: number }).id, ...area]);
          return { width: area[2], height: area[3], data: new Uint8Array(0) };
        },
      },
    });
    return { ...result, cuts, closed };
  };

  test('are cut out of them, and each file is only read once', async () => {
    const { requests, renderer, cuts, closed } = await start();
    const files = requests.map((url) => url.replace('http://game.test/play/', '')).sort();
    expect(files).toEqual(['art/b.sheet', 'art/large.webp', 'art/plain.png', 'atlases/1.webp', 'scenes/test.scene']);
    expect(cuts).toHaveLength(2);
    expect(new Set(cuts.map((cut) => (cut as number[])[0])).size).toBe(1);
    expect(renderer.textures.map(({ width, height }) => [width, height]).sort()).toEqual([[16, 16], [5, 5], [8, 4], [900, 900]]);
    // The larger picture is only kept while the scene loads.
    expect(closed).toHaveLength(3);
  });

  test('keep their names, also short ones, and what is beside them', async () => {
    const { game } = await start();
    expect(game.scene.find('b.png')!.sprite!.texture!.width).toBe(16);
  });
});

test('a file that is missing is told with who needs it', async () => {
  await expect(startTestGame({ nodes: [sprite('art/a.png')], project: { packed } })).rejects.toThrow('atlases/1.webp could not be loaded: the server answered 404. It is used in scenes/test.scene: nodes[0].sprite.texture');
});
