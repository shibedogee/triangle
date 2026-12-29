import { describe, expect, test } from 'vitest';
import type { MeshDraw } from '../../src/render/types.ts';
import type { ParticlesDef } from '../../src/runtime/particles.ts';
import type { TrailDef } from '../../src/runtime/trail.ts';
import { STEP, startTestGame } from './fakes.ts';

async function start(particles: ParticlesDef) {
  const result = await startTestGame({
    nodes: [{ name: 'Sparks', position: [5, 0], particles }],
    images: { 'a.png': [16, 32], 'b.png': [8, 8] },
  });
  const node = result.game.scene.find('Sparks')!;
  const draws = () => result.renderer.lastPicture!.views[0]!.items as readonly MeshDraw[];
  return { ...result, node, draws, particles: node.particles };
}

/** The middle of the first particle. */
function middle({ mesh, tx, ty }: MeshDraw) {
  const { positions } = mesh;
  return [(positions[0]! + positions[4]!) / 2 + tx, (positions[1]! + positions[5]!) / 2 + ty];
}

describe('particles', () => {
  test('are sent out at a steady rate and live for a time', async () => {
    const { game, particles } = await start({ rate: 60, lifetime: 0.5 });
    for (let i = 0; i < 30; i++) game.advance(STEP);
    expect(particles.count).toBeGreaterThanOrEqual(28);
    for (let i = 0; i < 60; i++) game.advance(STEP);
    expect(particles.count).toBeGreaterThanOrEqual(29);
    expect(particles.count).toBeLessThanOrEqual(31);
    particles.active = false;
    for (let i = 0; i < 40; i++) game.advance(STEP);
    expect(particles.count).toBe(0);
  });

  test('fly, fall, shrink and change their color', async () => {
    const { game, draws } = await start({
      ...{ rate: 0, burst: 1, texture: 'a.png', lifetime: 1, speed: 2, angle: 0, acceleration: [0, 10] },
      ...{ size: [1, 0], color: ['#ff0000', '#0000ff'], alpha: 1 },
    });
    game.advance(STEP);
    expect(middle(draws()[0]!)).toEqual([expect.closeTo(5), expect.closeTo(0)]);
    for (let i = 0; i < 30; i++) game.advance(STEP);
    const [draw] = draws();
    expect(middle(draw!)).toEqual([expect.closeTo(6, 1), expect.closeTo(1.25, 1)]);
    // The longer side of the image has the size.
    const { positions, colors } = draw!.mesh;
    expect(positions[5]! - positions[1]!).toBeCloseTo(0.5, 1);
    expect(positions[2]! - positions[0]!).toBeCloseTo(0.25, 1);
    expect(colors![0]!.toString(16)).toMatch(/^ff(7f|80)00(7f|80)$/);
  });

  test('stay behind in the world, or go with the node', async () => {
    for (const [space, x] of [['world', 5], ['node', 9]] as const) {
      const { game, draws, node } = await start({ rate: 0, burst: 1, speed: 0, space });
      game.advance(STEP);
      node.position.x = 9;
      game.advance(STEP);
      expect(middle(draws()[0]!)).toEqual([expect.closeTo(x), expect.closeTo(0)]);
    }
  });

  test('of a fast node leave no gaps', async () => {
    const { game, draws, node } = await start({ rate: 240, speed: 0, size: 0.1 });
    game.advance(STEP);
    node.position.x = 9;
    game.advance(STEP);
    const { positions, vertexCount } = draws()[0]!.mesh;
    const places = Array.from({ length: vertexCount / 4 }, (_, index) => positions[index * 8]! + 0.05).slice(4);
    expect(places).toEqual([6, 7, 8, 9].map((x) => expect.closeTo(x)));
  });

  test('end after a while, and their node with them', async () => {
    const { game, node, particles } = await start({ rate: 100, duration: 0.1, lifetime: 0.1, destroyWhenDone: true });
    let finished = 0;
    particles.onFinish(() => (finished += 1));
    for (let i = 0; i < 8; i++) game.advance(STEP);
    expect([particles.active, node.alive]).toEqual([false, true]);
    for (let i = 0; i < 8; i++) game.advance(STEP);
    expect([finished, node.alive]).toEqual([1, false]);
  });

  test('are never more than allowed, and use each of their images', async () => {
    const { game, particles, draws } = await start({ rate: 0, max: 50, texture: ['a.png', 'b.png'] });
    particles.burst(80);
    expect(particles.count).toBe(50);
    game.advance(STEP);
    expect(draws()).toHaveLength(2);
    expect(draws()[0]!.mesh.vertexCount + draws()[1]!.mesh.vertexCount).toBe(200);
    particles.clear();
    game.advance(STEP);
    expect(draws()).toHaveLength(0);
  });
});

describe('a trail', () => {
  const startTrail = async (trail: TrailDef) => {
    const { game, renderer } = await startTestGame({ nodes: [{ name: 'Sword', trail }] });
    const node = game.scene.find('Sword')!;
    const mesh = () => (renderer.lastPicture!.views[0]!.items as readonly MeshDraw[])[0]?.mesh;
    return { game, node, mesh };
  };

  test('follows the node and gets old', async () => {
    const { game, node, mesh } = await startTrail({ lifetime: 0.1, width: 1, alpha: [1, 0] });
    game.advance(STEP);
    expect(mesh()).toBeUndefined();
    for (let i = 1; i <= 3; i++) {
      node.position.x = i;
      game.advance(STEP);
    }
    const { positions, colors, vertexCount } = mesh()!;
    expect(vertexCount).toBe(8);
    // Two corners for each point, half a meter to both sides. The newest comes first.
    expect([...positions.slice(0, 4)]).toEqual([3, -0.5, 3, 0.5].map((value) => expect.closeTo(value)));
    expect(positions[12]).toBeCloseTo(0);
    expect(colors![0]! >>> 24).toBe(255);
    expect(colors![6]! >>> 24).toBeLessThan(140);
    for (let i = 0; i < 10; i++) game.advance(STEP);
    expect(mesh()).toBeUndefined();
  });

  test('can be cleared and stopped', async () => {
    const { game, node, mesh } = await startTrail({ lifetime: 1 });
    game.advance(STEP);
    node.position.x = 1;
    game.advance(STEP);
    expect(mesh()).toBeDefined();
    node.trail.clear();
    game.advance(STEP);
    expect(mesh()).toBeUndefined();
    node.trail.active = false;
    node.position.x = 2;
    game.advance(STEP);
    expect(mesh()).toBeUndefined();
  });
});
