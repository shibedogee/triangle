import { describe, expect, test } from 'vitest';
import { readProject } from '../../src/runtime/files/project-file.ts';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import type { Node2D } from '../../src/runtime/node.ts';
import { asDrawOrder } from '../../src/runtime/draw-order.ts';
import { STEP, startTestGame } from './fakes.ts';

/** Nodes that show something are known by their width. */
const NAMES = ['feet', 'body', 'head', 'arm'];
const part = (who: number, name: string, position: readonly [number, number], more: Partial<NodeDef> = {}): NodeDef => ({
  name, position, sprite: { texture: 'dot.png', size: [who * 10 + NAMES.indexOf(name) + 1, 1] }, pointer: { area: { x: -3, y: -3, width: 6, height: 6 } }, ...more,
});
/** Feet on the ground, with a body above them, a head on it, and an arm behind the body. */
const character = (who: number, position: readonly [number, number], more: Partial<NodeDef> = {}): NodeDef => ({
  ...part(who, 'feet', position, { layer: 'Actors', ...more }),
  name: `Actor ${who}`,
  children: [part(who, 'body', [0, -1], { children: [part(who, 'head', [0, -0.6]), part(who, 'arm', [0.2, 0], { z: -1 })] })],
});

async function start(nodes: readonly NodeDef[], sortBy: 'z' | 'y' = 'z') {
  const started = await startTestGame({
    project: { display: { width: 1000, height: 500 }, world: { pixelsPerMeter: 100 }, layers: [{ name: 'Actors', z: 5, sortBy }, { name: 'Sky', z: -5 }] },
    images: { 'dot.png': [8, 8] },
    nodes,
  });
  started.canvas.show(1000, 500);
  const { game, renderer } = started;
  /** What is drawn, from back to front, as the renderer sorts it. */
  const order = (): string => {
    game.advance(STEP);
    const { sprites } = renderer.frames.at(-1)!;
    return sprites.toSorted((a, b) => a.z - b.z).map(({ width }) => `${Math.floor(width / 10)}.${NAMES[(width % 10) - 1]}`).join(' ');
  };
  return { ...started, order };
}

const together = { drawsAsOne: true };
const WHOLE = '1.arm 1.feet 1.body 1.head 2.arm 2.feet 2.body 2.head';

describe('a character that is drawn as one', () => {
  test('without it, the parts of two characters mix', async () => {
    const { order } = await start([character(1, [0, 0]), character(2, [0.5, 0.3])], 'y');
    expect(order()).not.toBe(WHOLE);
  });

  test.each(['z', 'y'] as const)('its parts stay together on a layer that sorts by %s', async (sortBy) => {
    const { order } = await start([character(1, [0, 0], together), character(2, [0.5, 0.3], together)], sortBy);
    expect(order()).toBe(WHOLE);
  });

  test('on a layer that sorts by y, the place of its own node counts', async () => {
    const { order, game } = await start([character(1, [0, 0], together), character(2, [0.5, 0.3], together)], 'y');
    game.scene.find('Actor 1')!.position.y = 0.4;
    expect(order()).toBe('2.arm 2.feet 2.body 2.head 1.arm 1.feet 1.body 1.head');
  });

  test('its z counts among others, and one can hold another', async () => {
    const inner = character(2, [0, 0], { ...together, z: -1 });
    const outer = character(1, [0, 0], together);
    const { order } = await start([character(3, [0, 0], { ...together, z: 1 }), { ...outer, children: [...outer.children!, inner] }]);
    expect(order()).toBe('1.arm 2.arm 2.feet 2.body 2.head 1.feet 1.body 1.head 3.arm 3.feet 3.body 3.head');
  });

  test('scripts can change it, and it can fade', async () => {
    const { order, game } = await start([character(1, [0, 0]), character(2, [0, 0])]);
    const nodes = ['Actor 1', 'Actor 2'].map((name) => game.scene.find(name)!);
    expect(nodes[0]!.drawsAsOne).toBe(false);
    for (const node of nodes) node.drawsAsOne = true;
    expect(order()).toBe(WHOLE);
    nodes[0]!.opacity = 0.5;
    // The one that fades is a picture of its own now.
    expect(order()).toBe('2.arm 2.feet 2.body 2.head');
  });
});

describe('clicks go to what is drawn on top', () => {
  const touched = async (nodes: readonly NodeDef[], sortBy: 'z' | 'y', change?: (find: (name: string) => { opacity: number }) => void): Promise<string> => {
    const { game, canvas, order } = await start(nodes, sortBy);
    order();
    change?.((name) => game.scene.find(name)!);
    order();
    const found: string[] = [];
    for (const actor of ['Actor 1', 'Actor 2']) {
      for (const path of ['', '/body', '/body/head', '/body/arm']) game.scene.find(actor + path)?.pointer.onEnter(() => found.push(actor + path));
    }
    canvas.pointer('move', 500, 250, 0);
    game.advance(STEP);
    return found.join();
  };

  test.each(['z', 'y'] as const)('on a layer that sorts by %s', async (sortBy) => {
    // The arm of the second is behind its body, and its head is the last thing that is drawn.
    expect(await touched([character(1, [0, 0], together), character(2, [0.5, 0.3], together)], sortBy)).toBe('Actor 2/body/head');
    expect(await touched([character(2, [0.5, 0.3], together), character(1, [0, 0], together)], sortBy)).toBe(sortBy === 'y' ? 'Actor 2/body/head' : 'Actor 1/body/head');
  });

  test('something that is behind all others in a character in front is in front of the rest', async () => {
    const arm = { ...character(2, [0, 0], together), sprite: undefined, pointer: undefined, children: [part(2, 'arm', [0, 0], { z: -3 })] };
    const { sprite: _sprite, pointer: _pointer, ...only } = arm;
    const { game, canvas, order } = await start([character(1, [0, 0], together), only as NodeDef]);
    order();
    let isFound = false;
    game.scene.find('Actor 2/arm')!.pointer.onEnter(() => (isFound = true));
    canvas.pointer('move', 500, 250, 0);
    game.advance(STEP);
    expect(isFound).toBe(true);
  });

  test('what fades is one picture for clicks too', async () => {
    const nodes = [character(1, [0, 0]), character(2, [0, 0])];
    const arm = { ...nodes[1]!, children: [part(2, 'body', [0, -1], { z: -3 })] };
    expect(await touched([nodes[0]!, arm], 'z')).toBe('Actor 2');
    expect(await touched([nodes[0]!, { ...arm, z: 1, children: [part(2, 'body', [0, -1], { z: 0 })] }], 'z', (find) => (find('Actor 2').opacity = 0.5))).toBe('Actor 2/body');
  });
});

describe('the draw order is a whole number', () => {
  test.each([
    [0.4, 0], [0.5, 1], [2.6, 3], [-0.4, 0], [-1.6, -2], [7, 7],
    [32_767, 32_767], [32_767.4, 32_767], [40_000, 32_767], [Infinity, 32_767], [-32_768, -32_768], [-40_000, -32_768], [-Infinity, -32_768],
    [NaN, 0], [undefined as unknown as number, 0],
  ])('%d becomes %d', (given, kept) => {
    // `toBe` tells 0 from -0.
    expect(asDrawOrder(given)).toBe(kept);
  });

  const dot = (width: number, more: Partial<NodeDef> = {}): NodeDef => ({ name: `Dot ${width}`, sprite: { texture: 'dot.png', size: [width, 1] }, ...more });

  test('from a scene, from scripts and with tweens', async () => {
    const { game } = await start([dot(1, { z: 1.6 }), dot(2, { z: 40_000 })]);
    const [one, two] = ['Dot 1', 'Dot 2'].map((name) => game.scene.find(name)!) as [Node2D, Node2D];
    expect([one.z, two.z]).toEqual([2, 32_767]);
    one.z = -3.7;
    two.z -= 100_000;
    expect([one.z, two.z]).toEqual([-4, -32_768]);
    one.tween(one, { z: 6 }, { duration: 1, ease: 'linear' });
    const seen = new Set<number>();
    for (let i = 0; i < 70; i++) {
      game.advance(STEP);
      seen.add(one.z);
    }
    expect([...seen]).toEqual([-4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6]);
  });

  test('from a timeline, which knows its own value again after rounding', async () => {
    const animations = { up: { tracks: [{ property: 'z', keys: [{ time: 0, value: 0 }, { time: 1, value: 3 }] }] } };
    const { game } = await start([dot(1, { z: 5, timeline: { animations } })]);
    const node = game.scene.find('Dot 1')!;
    node.timeline.play('up');
    const seen = new Set<number>();
    for (let i = 0; i < 65; i++) {
      game.advance(STEP);
      seen.add(node.z);
    }
    expect([...seen]).toEqual([0, 1, 2, 3]);
  });

  test('of layers', () => {
    const { layers } = readProject({ format: 1, name: 'Game', startScene: 'scenes/a.scene', layers: [{ name: 'Low', z: 0.4 }, { name: 'High', z: 99_999 }] });
    expect([...layers.values()].map(({ z }) => z)).toEqual([0, 32_767]);
  });

  test('only what one node or layer says has a limit, not the sum with those above', async () => {
    const { order } = await start([
      { name: 'Front', z: 32_767, children: [part(1, 'feet', [0, 0], { z: 2 }), part(1, 'body', [0, 0], { z: 1 })] },
      part(2, 'feet', [0, 0], { z: 32_767 }),
    ]);
    expect(order()).toBe('2.feet 1.body 1.feet');
  });
});
