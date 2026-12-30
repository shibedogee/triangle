import { describe, expect, test } from 'vitest';
import type { MeshDraw } from '../../src/render/types.ts';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import { SceneView, type ViewNode } from '../../src/runtime/scene-view.ts';
import { FakeRenderer, projectFile } from './fakes.ts';

const box = { kind: 'box', width: 2, height: 2 } as const;
const FILES: Record<string, unknown> = {
  'crate.prefab': { format: 1, name: 'Crate', node: { name: 'Crate', children: [{ name: 'Lid', body: { shapes: [box] }, occluder: {} }] } },
  'level.tilemap': { format: 1, tileset: 'level.tileset', tileSize: [1, 1], chunks: [{ column: 0, row: 0, width: 2, cells: [1, 2] }] },
  'level.tileset': { format: 1, image: 'crate.png', grid: { width: 16, height: 16 }, tiles: { 0: { solid: true } } },
};

const viewNode = ({ children = [], ...def }: NodeDef): ViewNode => ({ id: def.name, def, children: children.map(viewNode) });

async function open(...defs: NodeDef[]) {
  const renderer = new FakeRenderer({ width: 640, height: 480 } as HTMLCanvasElement, 'auto');
  const view = new SceneView(renderer, {
    fetch: async (path) => (path in FILES ? Response.json(FILES[path]) : new Response('')),
    decodeImage: async () => ({ width: 32, height: 32, data: new Uint8Array(32 * 32 * 4).fill(255) }),
    loadFont: async () => { throw new Error('No fonts here'); },
    createCanvas: () => { throw new Error('No canvas here'); },
  } as ConstructorParameters<typeof SceneView>[1], projectFile({ files: Object.keys(FILES) }));
  const show = async (...nodes: NodeDef[]) => {
    await view.show(nodes.map(viewNode), '#000000');
    view.draw(1, { x: -10, y: -7, width: 20, height: 14 });
  };
  await show(...defs);
  return { view, show, light: () => renderer.lastPicture!.views[0]!.light!.lights[0] as MeshDraw };
}

const lamp: NodeDef = { name: 'Lamp', position: [-4, 0], light: { radius: 9, shadows: true } };

describe('shadows in the editor', () => {
  test('are cast by bodies, though there are only descriptions of them', async () => {
    const crate: NodeDef = { name: 'Crate', body: { shapes: [box] } };
    const { light, show } = await open(lamp, crate);
    // Without anything in its way it reaches as far to all sides.
    const farthestRight = () => Math.max(...Array.from({ length: light().mesh.vertexCount }, (_, i) => i)
      .filter((i) => Math.abs(light().mesh.positions[2 * i + 1]!) < 0.5).map((i) => light().mesh.positions[2 * i]!));
    expect(farthestRight()).toBeGreaterThan(8.9);
    await show(lamp, { ...crate, occluder: {} });
    // The lamp is 5 m away from the far side of the box, and its light ends a pixel and a half before that.
    expect(farthestRight()).toBeCloseTo(5 - 1.5 / 32);
  });

  test('come from the body, the solid tiles or the picture, whichever there is first', async () => {
    const { view } = await open(
      { name: 'Body', sprite: { texture: 'crate.png' }, body: { shapes: [box] } },
      { name: 'Trigger', sprite: { texture: 'crate.png' }, body: { type: 'static', shapes: [{ ...box, trigger: true }] } },
      { name: 'Tiles', tilemap: { map: 'level.tilemap' } },
      { name: 'Picture', sprite: { texture: 'crate.png' } },
      { name: 'Own', occluder: { points: [[0, 0], [1, 1]] } },
      { name: 'Nothing', occluder: {} },
    );
    expect(view.problems.size).toBe(0);
    expect(['Body', 'Trigger', 'Tiles', 'Picture', 'Own', 'Nothing', 'Nobody'].map((id) => view.shadeOf(id)))
      .toEqual(['body', 'picture', 'tiles', 'picture', 'points', null, null]);
  });

  test('are missing until something other than what carries the lamp has an occluder', async () => {
    const crate: NodeDef = { name: 'Crate', body: { shapes: [box] } };
    const { view, show } = await open(lamp, crate);
    expect(view.isShaded('Lamp')).toBe(false);
    await show(lamp, { ...crate, occluder: {} });
    expect(view.isShaded('Lamp')).toBe(true);
    await show(lamp, { ...crate, occluder: {}, visible: false });
    expect(view.isShaded('Lamp')).toBe(false);
    await show(lamp, { name: 'Empty', occluder: {} });
    expect(view.isShaded('Lamp')).toBe(false);
    await show({ ...crate, occluder: {}, children: [lamp] });
    expect(view.isShaded('Lamp')).toBe(false);
    await show(lamp, { name: 'Two', prefab: 'crate.prefab' });
    expect(view.isShaded('Lamp')).toBe(true);
  });
});
