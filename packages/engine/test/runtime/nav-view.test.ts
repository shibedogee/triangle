import { describe, expect, test } from 'vitest';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import { SceneView, type ViewNode } from '../../src/runtime/scene-view.ts';
import { FakeRenderer, projectFile } from './fakes.ts';

const FILES: Record<string, unknown> = {
  'gate.prefab': { format: 1, node: { name: 'Gate', children: [{ name: 'Post', position: [0, 1], body: { type: 'static', shapes: [{ kind: 'box', width: 1, height: 2 }] } }] } },
};

const viewNode = (def: NodeDef): ViewNode => ({ id: def.name, def, children: [] });
const wall = (name: string, x: number, more: Partial<NodeDef> = {}): NodeDef =>
  ({ name, position: [x, 2], body: { type: 'static', shapes: [{ kind: 'box', width: 1, height: 4 }] }, ...more });
const area = [[0, 0], [10, 0], [10, 6], [0, 6]] as const;

async function open(...defs: NodeDef[]) {
  const view = new SceneView(new FakeRenderer({} as HTMLCanvasElement, 'auto'), {
    fetch: async (path) => Response.json(FILES[path]),
    decodeImage: async () => { throw new Error('No images here'); },
    loadFont: async () => { throw new Error('No fonts here'); },
    createCanvas: () => { throw new Error('No canvas here'); },
  } as ConstructorParameters<typeof SceneView>[1], projectFile({ files: Object.keys(FILES) }));
  const show = (...nodes: NodeDef[]) => view.show(nodes.map(viewNode), null);
  await show(...defs);
  return { view, show };
}

describe('a navigation mesh in the editor', () => {
  test('is baked around the bodies of the scene, also those in prefabs', async () => {
    const ground: NodeDef = { name: 'Ground', navmesh: { area, clearance: 0.5 } };
    const { view } = await open(ground, wall('Wall', 5), wall('Off', 2, { enabled: false }), { name: 'Gate', position: [8, 0], prefab: 'gate.prefab' });
    expect(view.problems.size).toBe(0);
    const { points, polygons, from } = view.bakeMesh('Ground', ground.navmesh!)!;
    const has = (x: number, y: number) => points.some((point) => point[0] === x && point[1] === y);
    expect([has(4, 4.5), has(6, 4.5), has(7, 2.5), has(9, 2.5), has(1, 4.5)]).toEqual([true, true, true, true, false]);
    expect(polygons.length).toBeGreaterThan(2);
    expect(from).toMatch(/^[0-9a-f]{8}$/);
    expect(view.bakeMesh('Nobody', ground.navmesh!)).toBeNull();
  });

  test('is out of date once something in its way has changed, and not for what is far away', async () => {
    const make = (baked?: object): NodeDef => ({ name: 'Ground', navmesh: { area, ...(baked && { baked }) } as NonNullable<NodeDef['navmesh']> });
    const { view, show } = await open(make(), wall('Wall', 5), wall('Far', 30));
    expect(view.isMeshStale('Ground')).toBe(false);
    const ground = make(view.bakeMesh('Ground', { area })!);
    const isStale = async (...nodes: NodeDef[]) => {
      await show(ground, ...nodes);
      return view.isMeshStale('Ground');
    };
    expect(await isStale(wall('Wall', 5), wall('Far', 30))).toBe(false);
    expect(await isStale(wall('Wall', 5), wall('Far', 40), { name: 'Crate', position: [2, 2], body: { shapes: [{ kind: 'box', width: 1, height: 1 }] } })).toBe(false);
    expect(await isStale(wall('Wall', 5.1), wall('Far', 30))).toBe(true);
    expect(await isStale(wall('Far', 30))).toBe(true);
    expect(await isStale(wall('Wall', 5, { enabled: false }))).toBe(true);
    // The order of the nodes and moving everything together make no difference to the mesh.
    expect(await isStale(wall('Far', 30), wall('Wall', 5))).toBe(false);
    await show({ ...ground, position: [3, 0] }, wall('Wall', 8));
    expect(view.isMeshStale('Ground')).toBe(false);
    // Another clearance is another mesh.
    await show({ ...ground, navmesh: { ...ground.navmesh!, clearance: 0.7 } }, wall('Wall', 5));
    expect(view.isMeshStale('Ground')).toBe(true);
  });
});
