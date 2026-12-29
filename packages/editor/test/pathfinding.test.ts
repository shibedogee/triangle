import { writeFile } from 'node:fs/promises';
import CoffeeScript from 'coffeescript';
import { expect, test } from 'vitest';
import type { NodeDef } from 'triangle/files';
import { SceneView, type ViewNode } from '../../engine/src/runtime/scene-view.ts';
import { FakeRenderer, projectFile, STEP, startTestGame } from '../../engine/test/runtime/fakes.ts';
import { createPhysicsWorld } from '../../engine/test/runtime/real-physics.ts';
import baked from '../src/project/pathfinding/baked.json' with { type: 'json' };
import Crowd from '../src/project/pathfinding/crowd.ts';
import Gate from '../src/project/pathfinding/gate.ts';
import guardScript from '../src/project/pathfinding/guard.coffee?raw';
import { CHICK, nodes } from '../src/project/pathfinding/scene.ts';

const LAYERS = ['Background', 'World', 'Entities', 'UI'].map((name, index) => ({ name, z: index * 10 }));
const IMAGES = ['wall', 'pillar', 'floor', 'gate', 'flag', 'guard', 'hero', 'chick'].map((name) => `sprites/${name}.png`);

test('its mesh was baked from the walls as they are', async () => {
  const view = new SceneView(new FakeRenderer({} as HTMLCanvasElement, 'auto'), {
    fetch: async () => new Response(null, { status: 404 }),
  } as unknown as ConstructorParameters<typeof SceneView>[1], projectFile({ layers: LAYERS }));
  let count = 0;
  const toView = ({ children = [], sprite: _sprite, text: _text, ...def }: NodeDef): ViewNode => ({ id: def.name === 'Ground' ? 'Ground' : String((count += 1)), def, children: children.map(toView) });
  await view.show(nodes.map(toView), null);
  const now = view.bakeMesh('Ground', nodes.find(({ name }) => name === 'Ground')!.navmesh!);
  // `BAKE=1 npx vitest run packages/editor/test/pathfinding.test.ts` writes it again.
  if (process.env.BAKE) await writeFile(new URL('../src/project/pathfinding/baked.json', import.meta.url), `${JSON.stringify(now)}\n`);
  else expect(baked).toEqual(now);
});

/** The guard as he runs in a game. Tests can't import CoffeeScript. */
async function load(source: string): Promise<unknown> {
  const incline = await import('incline');
  const code = CoffeeScript.compile(source, { bare: true }).replace(/^import [^;]*;$/m, '').replace('export default', 'return');
  return new Function('Navigation', 'Node2D', code)(incline.Navigation, incline.Node2D);
}

async function start() {
  const hero = (await import('../src/project/pathfinding/hero.js' as string)) as { default: unknown };
  const { game, canvas, errors } = await startTestGame({
    project: {
      layers: LAYERS, world: { pixelsPerMeter: 32, gravity: [0, 0] },
      input: { actions: { go: { kind: 'button', bindings: [{ mouse: 0 }] }, gate: { kind: 'button', bindings: ['Space'] } } },
    },
    images: Object.fromEntries(IMAGES.map((path) => [path, [32, 32]])), platform: { createPhysicsWorld }, nodes,
    files: { 'prefabs/chick.prefab': JSON.stringify({ format: 1, name: 'Chick', node: CHICK }) },
    scripts: { 'scripts/hero.js': hero.default, 'scripts/crowd.ts': Crowd, 'scripts/gate.ts': Gate, 'scripts/guard.coffee': await load(guardScript) },
  });
  canvas.show(1280, 720);
  const find = (name: string) => game.scene.find(name)!;
  const run = (seconds: number, until: () => boolean = () => false): number => {
    let steps = 0;
    for (; steps < seconds * 60 && !until(); steps++) game.advance(STEP);
    return steps / 60;
  };
  const click = (x: number, y: number): void => {
    canvas.pointer('down', 640 + x * 32, 360 + y * 32, 1);
    game.advance(STEP);
    canvas.pointer('up', 640 + x * 32, 360 + y * 32, 0);
    game.advance(STEP);
  };
  return { game, find, run, click, errors, chicks: () => game.scene.findAll({ component: 'agent' }).filter(({ name }) => name.startsWith('Chick')) };
}

test('the hero walks to a click, the crowd follows, and the open gate is a shorter way', async () => {
  const { find, run, click, errors, chicks } = await start();
  const hero = find('Hero');
  run(1);
  expect(errors).toEqual([]);
  expect(chicks()).toHaveLength(40);
  click(12, 4);
  expect(hero.agent.moving).toBe(true);
  const around = run(30, () => !hero.agent.moving);
  expect([hero.position.x, hero.position.y].map(Math.round)).toEqual([12, 4]);
  run(12);
  const far = chicks().filter(({ position }) => Math.hypot(position.x - 12, position.y - 4) > 6);
  expect(far).toHaveLength(0);
  // Back to the start, with the gate open.
  click(-14, -7);
  find('Gate').find('Bars')!.enabled = false;
  find('Ground').navmesh.bake();
  const through = run(30, () => !hero.agent.moving);
  expect([hero.position.x, hero.position.y].map(Math.round)).toEqual([-14, -7]);
  expect(through).toBeLessThan(around - 1);
  expect(errors).toEqual([]);
}, 20_000);

test('the guard wanders about, and chases the hero in sight', async () => {
  const { find, run, errors } = await start();
  const [guard, hero] = [find('Guard'), find('Hero')];
  const sign = () => guard.find('Sign')!.text.text;
  const places = new Set<string>();
  run(6, () => { places.add(guard.position.x.toFixed(0)); return false; });
  expect(places.size).toBeGreaterThan(2);
  guard.setWorldPosition(12, 5);
  hero.setWorldPosition(8, 5);
  run(0.3);
  expect(sign()).toBe('!');
  expect(run(5, () => sign() === 'Got you!')).toBeLessThan(5);
  expect(errors).toEqual([]);
});
