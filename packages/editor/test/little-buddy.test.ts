import { readFileSync } from 'node:fs';
import { Random } from 'incline';
import { expect, test, vi } from 'vitest';
import type { NodeDef } from 'triangle/files';
import { STEP, startTestGame } from '../../engine/test/runtime/fakes.ts';
import { createPhysicsWorld } from '../../engine/test/runtime/real-physics.ts';
import { FLOOR, IMAGES, LAYERS, nodes, WALL } from '../src/project/little-buddy/scene.ts';
import { classesOf } from './built.ts';

const scripts = await classesOf({ 'scripts/buddy.ts': readFileSync(new URL('../src/project/little-buddy/buddy.ts', import.meta.url), 'utf8') });

/** How far his middle is above the ground when he stands. */
const STANDING = 2.15;
const LIMBS = ['ArmL', 'ArmL/HandL', 'ArmR', 'ArmR/HandR', 'LegL', 'LegL/FootL', 'LegR', 'LegR/FootR'];

async function start() {
  const started = await startTestGame({
    // 20 pixels are a meter, and the middle of the picture is the middle of the world.
    project: { display: { width: 800, height: 450 }, world: { pixelsPerMeter: 20, gravity: [0, 9.81] }, layers: LAYERS },
    images: Object.fromEntries(IMAGES.map((path) => [path, [64, 64]])),
    platform: { createPhysicsWorld },
    scripts,
    nodes: nodes as readonly NodeDef[],
  });
  const { game, canvas } = started;
  canvas.show(800, 450);
  const find = (path: string) => game.scene.find(path)!;
  const buddy = find('Buddy');
  const run = (seconds: number, watch?: () => void): void => { for (let i = 0; i < Math.round(seconds / STEP); i++) { game.advance(STEP); watch?.(); } };
  /** Moves the pointer there, in meters. */
  const pointer = (type: 'down' | 'move' | 'up', x: number, y: number): void => { canvas.pointer(type, 400 + x * 20, 225 + y * 20, type === 'up' ? 0 : 1); game.advance(STEP); };
  /** Holds something and moves it evenly from one place to another. */
  const drag = (from: readonly [number, number], to: readonly [number, number], seconds: number, watch?: () => void): void => {
    const steps = Math.round(seconds / STEP);
    for (let i = 1; i <= steps; i++) {
      pointer('move', from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps);
      watch?.();
    }
  };
  const isStanding = (): boolean => Math.abs(buddy.rotation) < 0.01 && Math.abs(FLOOR - STANDING - buddy.position.y) < 0.05 && LIMBS.every((path) => !find(`Buddy/${path}`).body.enabled);
  return { ...started, find, buddy, run, pointer, drag, isStanding };
}

test('he stands on his feet, and walks about by himself', async () => {
  const { buddy, run, isStanding, errors } = await start();
  run(1);
  expect(errors).toEqual([]);
  expect(isStanding()).toBe(true);
  const places = new Set<number>();
  run(20, () => places.add(Math.round(buddy.position.x)));
  expect(places.size).toBeGreaterThan(2);
  expect(isStanding()).toBe(true);
  expect(errors).toEqual([]);
});

test('he turns around before he squeezes the ball against the wall, which would throw him up', async () => {
  // This way he always walks to the left, where the ball is.
  const chance = vi.spyOn(Random, 'chance').mockReturnValue(false);
  const { find, buddy, run } = await start();
  let highest = Infinity;
  run(40, () => { highest = Math.min(highest, buddy.position.y); });
  chance.mockRestore();
  expect(find('Beach ball').position.x).toBeLessThan(-14);
  expect(buddy.position.x).toBeLessThan(-8);
  expect(highest).toBeGreaterThan(FLOOR - STANDING - 0.1);
});

test('held in the air, his arms and legs hang down, and they lag behind when he is swung', async () => {
  const { find, buddy, run, pointer, drag } = await start();
  run(0.5);
  const { x, y } = buddy.position;
  pointer('down', x, y);
  drag([x, y], [0, -2], 0.5);
  run(4);
  expect(buddy.position.x).toBeCloseTo(0, 0);
  expect(buddy.position.y).toBeCloseTo(-2, 0);
  for (const path of ['ArmL/HandL', 'ArmR/HandR', 'LegL/FootL', 'LegR/FootR']) {
    const [hand, arm] = [find(`Buddy/${path}`), find(`Buddy/${path.split('/')[0]}`)];
    expect(hand.worldPosition.y).toBeGreaterThan(arm.worldPosition.y + 0.4);
  }
  const [foot, hip] = [find('Buddy/LegL/FootL'), find('Buddy/LegL')];
  let lag = 0;
  drag([0, -2], [8, -2], 0.4, () => { lag = Math.max(lag, hip.worldPosition.x - foot.toWorld(0, 0.5).x); });
  expect(lag).toBeGreaterThan(0.5);
});

test('thrown at a wall he bounces off, stays in the room, and gets back up', async () => {
  const { buddy, run, pointer, drag, isStanding, errors } = await start();
  run(0.5);
  const { x, y } = buddy.position;
  pointer('down', x, y);
  drag([x, y], [-4, 0], 0.4);
  drag([-4, 0], [6, -3], 0.25);
  pointer('up', 6, -3);
  expect(buddy.body.velocity.x).toBeGreaterThan(10);
  let slowest = 0;
  run(2, () => {
    slowest = Math.min(slowest, buddy.body.velocity.x);
    expect(Math.abs(buddy.position.x)).toBeLessThan(WALL);
    expect(buddy.position.y).toBeLessThan(FLOOR);
  });
  expect(slowest).toBeLessThan(-3);
  let up = 0;
  run(12, () => { if (isStanding()) up += 1; });
  expect(up).toBeGreaterThan(60);
  expect(errors).toEqual([]);
});

test('he can be swung around by one hand', async () => {
  const { find, buddy, run, pointer, drag } = await start();
  run(0.5);
  const hand = find('Buddy/ArmR/HandR').toWorld(0, 0.5);
  pointer('down', hand.x, hand.y);
  drag([hand.x, hand.y], [2, -4], 0.6);
  run(5);
  // He hangs on it, upside down or not.
  const now = find('Buddy/ArmR/HandR').toWorld(0, 0.5);
  expect(now.x).toBeCloseTo(2, 0);
  expect(now.y).toBeCloseTo(-4, 0);
  expect(buddy.position.y).toBeGreaterThan(now.y + 1.5);
});
