import { describe, expect, test } from 'vitest';
import { colorAt } from '../../src/color.ts';
import { rampAt } from '../../src/math.ts';
import { type DrawItem, type MeshDraw, PARTICLE_SIZE, type ParticlesDraw } from '../../src/render/types.ts';
import { IDENTITY } from '../../src/runtime/affine.ts';
import type { DrawList } from '../../src/runtime/draw-list.ts';
import { FieldParticles } from '../../src/runtime/particle-field.ts';
import type { ParticlesDef } from '../../src/runtime/particles.ts';
import { packColor } from '../../src/runtime/quads.ts';
import type { TrailDef } from '../../src/runtime/trail.ts';
import { STEP, startTestGame } from './fakes.ts';

/** A particle as it is drawn. */
interface Seen {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** 0xAABBGGRR. */
  readonly color: number;
}

/** What a list of particles shows, wherever they are moved. */
function look(draws: readonly DrawItem[]): Seen[][] {
  return draws.map((draw) => ('field' in draw ? inField(draw) : inMesh(draw as MeshDraw)));
}

function inMesh({ mesh, tx, ty }: MeshDraw): Seen[] {
  const { positions, colors, vertexCount } = mesh;
  return Array.from({ length: vertexCount / 4 }, (_, index) => {
    const at = (corner: number): [number, number] => [positions[8 * index + 2 * corner]!, positions[8 * index + 2 * corner + 1]!];
    const [[x, y], [rightX, rightY], [farX, farY]] = [at(0), at(1), at(2)];
    return {
      x: (x + farX) / 2 + tx,
      y: (y + farY) / 2 + ty,
      width: Math.hypot(rightX - x, rightY - y),
      height: Math.hypot(farX - rightX, farY - rightY),
      color: colors![4 * index]!,
    };
  });
}

/** The same as the shader in `render/particles/module.ts`. */
function inField({ field, tx, ty }: ParticlesDraw): Seen[] {
  const { texture, time, acceleration } = field;
  const seen: Seen[] = [];
  for (const { data, count } of field.chunks) {
    for (let start = 0; start < count * PARTICLE_SIZE; start += PARTICLE_SIZE) {
      const [x, y, velocityX, velocityY, , , birth, life] = data.subarray(start) as unknown as number[];
      const age = time - birth!;
      if (age >= life!) continue;
      const scale = rampAt(field.size, age / life!) / Math.max(texture.width, texture.height);
      seen.push({
        x: x! + (velocityX! + (acceleration.x * age) / 2) * age + tx,
        y: y! + (velocityY! + (acceleration.y * age) / 2) * age + ty,
        width: texture.width * scale,
        height: texture.height * scale,
        color: packColor(colorAt(field.color, age / life!), rampAt(field.alpha, age / life!)),
      });
      const last = seen.at(-1)!;
      const half = Math.hypot(last.width, last.height) / 2;
      expect(last.x - half - tx).toBeGreaterThanOrEqual(field.minX - 1e-4);
      expect(last.x + half - tx).toBeLessThanOrEqual(field.maxX + 1e-4);
      expect(last.y - half - ty).toBeGreaterThanOrEqual(field.minY - 1e-4);
      expect(last.y + half - ty).toBeLessThanOrEqual(field.maxY + 1e-4);
    }
  }
  return seen;
}

async function start(particles: ParticlesDef) {
  const result = await startTestGame({
    nodes: [{ name: 'Sparks', position: [5, 0], particles }],
    images: { 'a.png': [16, 32], 'b.png': [8, 8] },
  });
  const node = result.game.scene.find('Sparks')!;
  const draws = () => result.renderer.lastPicture!.views[0]!.items;
  const seen = () => look(draws());
  return { ...result, node, draws, seen, particles: node.particles };
}

describe.each([['', false], [' on the graphics card', true]])('particles%s', (_, gpu) => {
  test('are sent out at a steady rate and live for a time', async () => {
    const { game, particles, seen } = await start({ gpu, rate: 60, lifetime: 0.5 });
    for (let i = 0; i < 30; i++) game.advance(STEP);
    expect(particles.count).toBeGreaterThanOrEqual(28);
    for (let i = 0; i < 60; i++) game.advance(STEP);
    expect(particles.count).toBeGreaterThanOrEqual(29);
    expect(particles.count).toBeLessThanOrEqual(31);
    expect(Math.abs(seen()[0]!.length - particles.count)).toBeLessThanOrEqual(1);
    particles.active = false;
    for (let i = 0; i < 40; i++) game.advance(STEP);
    expect(particles.count).toBe(0);
    expect(seen()).toEqual([]);
  });

  test('fly, fall, shrink and change their color', async () => {
    const { game, draws, seen } = await start({
      ...{ gpu, rate: 0, burst: 1, texture: 'a.png', lifetime: 1, speed: 2, angle: 0, acceleration: [0, 10] },
      ...{ size: [1, 0], color: ['#ff0000', '#0000ff'], alpha: 1 },
    });
    game.advance(STEP);
    expect('field' in draws()[0]!).toBe(gpu);
    expect(seen()[0]![0]).toMatchObject({ x: expect.closeTo(5), y: expect.closeTo(0) });
    for (let i = 0; i < 30; i++) game.advance(STEP);
    const { x, y, width, height, color } = seen()[0]![0]!;
    expect([x, y]).toEqual([expect.closeTo(6, 1), expect.closeTo(1.25, 1)]);
    // The longer side of the image has the size.
    expect([width, height]).toEqual([expect.closeTo(0.25, 1), expect.closeTo(0.5, 1)]);
    expect(color.toString(16)).toMatch(/^ff(7f|80)00(7f|80)$/);
  });

  test('stay behind in the world, or go with the node', async () => {
    for (const [space, x] of [['world', 5], ['node', 9]] as const) {
      const { game, seen, node } = await start({ gpu, rate: 0, burst: 1, speed: 0, space });
      game.advance(STEP);
      node.position.x = 9;
      game.advance(STEP);
      expect(seen()[0]![0]).toMatchObject({ x: expect.closeTo(x), y: expect.closeTo(0) });
    }
  });

  test('of a fast node leave no gaps', async () => {
    const { game, seen, node } = await start({ gpu, rate: 240, speed: 0, size: 0.1 });
    game.advance(STEP);
    node.position.x = 9;
    game.advance(STEP);
    expect(seen()[0]!.map(({ x }) => x).slice(4)).toEqual([6, 7, 8, 9].map((x) => expect.closeTo(x)));
  });

  test('end after a while, and their node with them', async () => {
    const { game, node, particles } = await start({ gpu, rate: 100, duration: 0.1, lifetime: 0.1, destroyWhenDone: true });
    let finished = 0;
    particles.onFinish(() => (finished += 1));
    for (let i = 0; i < 8; i++) game.advance(STEP);
    expect([particles.active, node.alive]).toEqual([false, true]);
    for (let i = 0; i < 8; i++) game.advance(STEP);
    expect([finished, node.alive]).toEqual([1, false]);
  });

  test('are never more than allowed, and use each of their images', async () => {
    const { game, particles, seen } = await start({ gpu, rate: 0, max: 50, texture: ['a.png', 'b.png'] });
    particles.burst(80);
    expect(particles.count).toBe(50);
    game.advance(STEP);
    expect(seen()).toHaveLength(2);
    expect(seen()[0]!.length + seen()[1]!.length).toBe(50);
    particles.clear();
    game.advance(STEP);
    expect(seen()).toHaveLength(0);
    particles.burst(3);
    game.advance(STEP);
    expect(seen().flat()).toHaveLength(3);
  });

  test('that fly already feel a change of the wind', async () => {
    const { game, particles, seen } = await start({ gpu, rate: 0, burst: 1, lifetime: 9, speed: 2, angle: 0, acceleration: [0, 10] });
    for (let i = 0; i <= 60; i++) game.advance(STEP);
    particles.acceleration.x = -4;
    particles.acceleration.y = 0;
    for (let i = 0; i < 60; i++) game.advance(STEP);
    // One second of falling, and one of flying on while it is blown back.
    expect(seen()[0]![0]).toMatchObject({ x: expect.closeTo(5 + 2 + 2 - 2, 3), y: expect.closeTo(5 + 10, 3) });
    expect(seen()[0]![0]!.color >>> 24).toBeCloseTo(255 * (1 - 2 / 9), -1);
  });
});

describe('particles on the graphics card', () => {
  test('are written once, and only the new ones are new', async () => {
    const { game, draws } = await start({ gpu: true, rate: 600, lifetime: [0.2, 0.4], max: 100_000 });
    const chunk = () => (draws()[0] as ParticlesDraw).field.chunks[0]!;
    game.advance(STEP);
    const { data, version, count } = chunk();
    const first = data.slice(0, count * PARTICLE_SIZE);
    for (let i = 0; i < 60; i++) game.advance(STEP);
    expect(chunk().version).toBe(version);
    expect(chunk().count).toBeCloseTo(count + 600, -1);
    expect(chunk().data.slice(0, first.length)).toEqual(first);
  });

  test('use a buffer again when all in it are gone, and stay in order', async () => {
    const { game, draws, seen, node } = await start({ gpu: true, rate: 6000, speed: 0, lifetime: [0.05, 0.1], max: 700 });
    const buffers = new Set<Float32Array>();
    for (let i = 0; i < 120; i++) {
      node.position.x = i;
      game.advance(STEP);
      const { chunks } = (draws()[0] as ParticlesDraw).field;
      expect(chunks.length).toBeLessThanOrEqual(3);
      for (const { data } of chunks) buffers.add(data);
      const places = seen()[0]!.map(({ x }) => x);
      expect(places).toEqual(places.toSorted((one, other) => one - other));
    }
    expect(buffers.size).toBeLessThanOrEqual(3);
  });

  test('stay exact when they have been sent out for hours', () => {
    const look = { size: 1, color: 0xffffff, alpha: 1, blend: 'normal', acceleration: { x: 0, y: 1 } } as const;
    const store = new FieldParticles([{ width: 1, height: 1, destroy() {} }], 1000, look);
    const items: ParticlesDraw[] = [];
    const list = { particles: (field: ParticlesDraw['field']) => items.push({ field, tx: 0, ty: 0 } as ParticlesDraw) } as unknown as DrawList;
    for (let hour = 0; hour < 5; hour++) {
      for (let i = 0; i < 36; i++) {
        store.move(99.9);
        store.add(3, 4, 1, 0, 0, 0, 150, 0, 0);
      }
      store.move(0.5);
      items.length = 0;
      store.draw(list, IDENTITY, 0);
      expect(items[0]!.field.time).toBeLessThan(1024);
      expect(store.count).toBe(2);
      const newest = inField(items[0]!).at(-1)!;
      expect([newest.x, newest.y]).toEqual([expect.closeTo(3.5, 3), expect.closeTo(4.125, 3)]);
    }
  });

  test('can be many more', async () => {
    await expect(start({ max: 200_000 })).rejects.toThrow('nodes[0].particles.max can be up to 100000, and up to 1000000 with "gpu": true');
    await expect(start({ gpu: true, max: 2_000_000 })).rejects.toThrow('particles.max');
    const { game, particles } = await start({ gpu: true, rate: 0, burst: 200_000, max: 200_000 });
    game.advance(STEP);
    expect(particles.count).toBe(200_000);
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
