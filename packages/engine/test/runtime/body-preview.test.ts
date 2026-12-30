import { describe, expect, test } from 'vitest';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import { SceneView, type ViewNode } from '../../src/runtime/scene-view.ts';
import { touchPoints } from '../../src/runtime/touch-points.ts';
import { World } from '../../src/physics/world.ts';
import type { Node2D } from '../../src/runtime/node.ts';
import { load } from '../physics/helpers.ts';
import { FakeRenderer, projectFile } from './fakes.ts';

const box2d = await load('simd');
const FILES: Record<string, unknown> = {
  'crate.prefab': { format: 1, node: { name: 'Crate', body: { shapes: [{ kind: 'box', width: 1, height: 1 }] } } },
  'cart.prefab': { format: 1, node: { name: 'Cart', children: [{ name: 'Wheel', body: { shapes: [{ kind: 'circle', radius: 0.5 }] } }] } },
};
const viewNode = ({ children = [], ...def }: NodeDef): ViewNode => ({ id: `#${def.name}`, def, children: children.map(viewNode) });
const ground: NodeDef = { name: 'Ground', position: [0, 5.5], body: { type: 'static', shapes: [{ kind: 'box', width: 40, height: 1 }] } };
const crate = (name: string, x: number, y: number, more: Partial<NodeDef> = {}): NodeDef => ({ name, position: [x, y], body: { shapes: [{ kind: 'box', width: 1, height: 1 }] }, ...more });

async function open(...defs: NodeDef[]) {
  const view = new SceneView(new FakeRenderer({} as HTMLCanvasElement, 'auto'), {
    fetch: async (path) => Response.json(FILES[path]),
    decodeImage: async () => { throw new Error('No images here'); },
    loadFont: async () => { throw new Error('No fonts here'); },
    createCanvas: () => { throw new Error('No canvas here'); },
  } as ConstructorParameters<typeof SceneView>[1], projectFile({ files: Object.keys(FILES) }));
  const show = (...nodes: NodeDef[]) => view.show(nodes.map(viewNode), null);
  await show(...defs);
  view.usePhysics(() => new World<Node2D>(box2d, { gravity: [0, 10] }));
  const heightOf = (name: string): number => view.bodies.find(({ id }) => id === `#${name}`)!.centerOfMass.y;
  return { view, show, heightOf };
}

describe('the physics preview of a scene', () => {
  test('moves bodies step by step, and puts them back', async () => {
    const { view, heightOf } = await open(ground, crate('One', 0, 3.5), crate('Two', 5, 4.5));
    expect(view.physicsStats).toMatchObject({ bodies: 3, joints: 0 });
    expect(view.touches).toEqual([]);
    view.stepPhysics(120);
    expect(view.physicsSteps).toBe(120);
    expect(heightOf('One')).toBeCloseTo(4.5, 1);
    expect(view.touches.map(({ ids }) => ids)).toEqual([['#Ground', '#Two'], ['#Ground', '#One']]);
    expect(view.physicsStats).toMatchObject({ contacts: 2, islands: 2 });
    const [touch] = view.touches;
    expect(touch!.points.map(({ x, y, normal }) => [Math.round(Math.abs(x) * 10) / 10, Math.round(y), normal.x, Math.abs(normal.y)])).toEqual([[5.5, 5, 0, 1], [4.5, 5, 0, 1]]);
    view.resetPhysics();
    expect(view.physicsSteps).toBe(0);
    expect(heightOf('One')).toBe(3.5);
    view.usePhysics(null);
    expect([view.bodies, view.touches, view.physicsStats]).toEqual([[], [], null]);
    // Steps without bodies do nothing.
    view.stepPhysics();
    expect(view.physicsSteps).toBe(0);
  });

  test('goes on when the scene is changed, except for what was moved', async () => {
    const { view, show, heightOf } = await open(crate('One', 0, 0), crate('Two', 5, 0));
    view.stepPhysics(60);
    const height = heightOf('One');
    expect(height).toBeGreaterThan(4);
    await show({ ...crate('One', 0, 0), body: { shapes: [{ kind: 'circle', radius: 1 }] } }, crate('Two', 5, 1), crate('Three', 9, 0));
    expect([heightOf('One'), heightOf('Two'), heightOf('Three')]).toEqual([expect.closeTo(height, 5), 1, 0]);
    view.stepPhysics(1);
    // It still is as fast as it was.
    expect(heightOf('One') - height).toBeCloseTo(10 / 60, 1);
    view.resetPhysics();
    expect([heightOf('One'), heightOf('Two')]).toEqual([0, 1]);
  });

  test('counts the groups that touch or are joined, and has the joints', async () => {
    const { view } = await open(ground, crate('One', 0, 4.5), crate('Two', 0, 3.5), crate('Three', 5, 4.5, {}), {
      ...crate('Four', 9, 4.5), body: { shapes: [{ kind: 'circle', radius: 0.5 }], joints: [{ kind: 'distance', b: 'Three' }] },
    });
    view.stepPhysics(10);
    expect(view.physicsStats).toMatchObject({ bodies: 5, joints: 1, islands: 2 });
    expect(view.bodies.map(({ id, joints }) => [id, joints.length])).toEqual([['#Ground', 0], ['#One', 0], ['#Two', 0], ['#Three', 0], ['#Four', 1]]);
  });

  test('shows the bodies of prefabs, those inside as part of their instance', async () => {
    const { view } = await open(crate('Plain', 0, 0), { name: 'Box', prefab: 'crate.prefab', position: [3, 0] }, { name: 'Cart 1', prefab: 'cart.prefab', position: [6, 1] });
    expect(view.bodies.map(({ id, inside, centerOfMass }) => [id, inside, centerOfMass.x])).toEqual([['#Plain', false, 0], ['#Box', false, 3], ['#Cart 1', true, 6]]);
    view.stepPhysics(30);
    expect(view.bodies.every(({ centerOfMass, awake }) => centerOfMass.y > 1 && awake)).toBe(true);
  });

  test('leaves out what can\'t be made, says so at its node, and runs the rest', async () => {
    const hold = (b: string): NodeDef => ({ ...crate('One', 0, 0), body: { shapes: [{ kind: 'box', width: 1, height: 1 }], joints: [{ kind: 'weld', b }] } });
    const { view, show } = await open(hold('Nobody'), crate('Two', 5, 0));
    expect(view.problems.get('#One')!.get('body')!.message).toMatch(/names the node "Nobody", which isn't in the scene/);
    view.stepPhysics(30);
    expect(view.bodies.map(({ centerOfMass }) => centerOfMass.y > 1)).toEqual([true, true]);
    await show(hold('Two'), crate('Two', 5, 0));
    expect(view.problems.size).toBe(0);
    await show(hold('One'), crate('Two', 5, 0));
    expect(view.problems.get('#One')!.get('body')!.message).toMatch(/can't be made/);
    view.usePhysics(null);
    expect(view.problems.size).toBe(0);
  });
});

describe('where shapes touch', () => {
  const square = (x: number, y: number, size = 1) => [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([dx, dy]) => ({ x: x + (dx! * size) / 2, y: y + (dy! * size) / 2 }));

  test('a side has two points, a corner one', () => {
    const up = { x: 0, y: -1 };
    expect(touchPoints(square(0, 0), square(0, 1.001), up)).toEqual([-0.5, 0.5].map((x) => ({ x, y: expect.closeTo(0.5, 2), normal: { x: 0, y: -1 } })));
    const diamond = [[0, -1], [1, 0], [0, 1], [-1, 0], [0, -1]].map(([x, y]) => ({ x: x!, y: y! }));
    expect(touchPoints(diamond, square(0, 1.5), up)).toEqual([{ x: 0, y: 1, normal: { x: 0, y: -1 } }]);
    expect(touchPoints(square(0, 0), square(0, 3), up)).toEqual([]);
  });

  test('a small shape on a large one touches with its own corners', () => {
    expect(touchPoints(square(3, 0), square(0, 10.5, 20), { x: 0, y: -1 }).map(({ x, y }) => [Math.abs(x - 3), y])).toEqual([[0.5, 0.5], [0.5, 0.5]]);
  });
});
