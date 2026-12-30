import { describe, expect, test } from 'vitest';
import { type FrameTiming, GameLoop } from '../../src/runtime/game-loop.ts';
import { Node2D } from '../../src/runtime/node.ts';
import { FakeClock, STEP, startTestGame } from './fakes.ts';

function createLoop(onFrame: (timing: FrameTiming) => void = () => {}) {
  const clock = new FakeClock();
  const frames: FrameTiming[] = [];
  const failures: unknown[] = [];
  const loop = new GameLoop(
    clock,
    (timing) => {
      frames.push({ ...timing });
      onFrame(timing);
    },
    (error) => failures.push(error),
  );
  const steps = () => frames.reduce((sum, frame) => sum + frame.steps, 0);
  return { clock, loop, frames, failures, steps };
}

describe('the loop', () => {
  test.each([30, 60, 75, 144, 240])('at %i frames per second a second has 60 steps', (rate) => {
    const { clock, loop, frames, steps } = createLoop();
    loop.start();
    clock.tick(0);
    for (let frame = 0; frame < rate * 2; frame++) clock.tick(1000 / rate);
    // The first frame counts as one step.
    expect(steps()).toBeGreaterThanOrEqual(120);
    expect(steps()).toBeLessThanOrEqual(121);
    expect(loop.fps).toBeCloseTo(rate);
    for (const { alpha, dt } of frames.slice(1)) {
      expect(alpha).toBeGreaterThanOrEqual(0);
      expect(alpha).toBeLessThanOrEqual(1);
      expect(dt).toBeCloseTo(1 / rate);
    }
  });

  test.each([[60, 60, 60], [144, 60, 60], [240, 30, 30], [30, 60, 30], [75, 60, 60]])('a screen with %i pictures per second and a limit of %i has %i', (rate, most, expected) => {
    const clock = new FakeClock();
    let count = 0;
    let seconds = 0;
    const loop = new GameLoop(clock, ({ dt }) => { count += 1; seconds += dt; }, () => {}, () => 1, most);
    loop.start();
    clock.tick(0);
    // No screen is exactly on time.
    for (let frame = 0; frame < rate * 4; frame++) clock.tick(1000 / rate + (frame % 2 === 0 ? 0.3 : -0.3));
    expect(Math.abs(count - 1 - expected * 4)).toBeLessThanOrEqual(2);
    expect(seconds).toBeCloseTo(4, 0);
  });

  test('alpha is how much of a step is left over', () => {
    const { loop, frames } = createLoop();
    loop.advance(STEP * 1.25);
    loop.advance(STEP * 0.5);
    loop.advance(STEP * 0.25);
    expect(frames.map((frame) => frame.steps)).toEqual([1, 0, 1]);
    expect(frames[0]?.alpha).toBeCloseTo(0.25);
    expect(frames[1]?.alpha).toBeCloseTo(0.75);
    expect(frames[2]?.alpha).toBeCloseTo(0);
  });

  test('steps do not get lost to rounding', () => {
    const { loop, frames } = createLoop();
    for (let frame = 0; frame < 600; frame++) loop.advance(STEP);
    for (let frame = 0; frame < 600; frame++) loop.advance(0.1 / 6);
    expect(frames.every((frame) => frame.steps === 1)).toBe(true);
  });

  test('after a long pause the game goes on with 5 steps at most', () => {
    const { clock, loop, frames } = createLoop();
    loop.start();
    clock.tick(16);
    clock.tick(3_600_000);
    clock.tick(1000 / 60);
    expect(frames[1]).toMatchObject({ steps: 5, dt: 5 * STEP });
    expect(frames[2]?.steps).toBe(1);
  });

  test('stop and start leave out the time in between', () => {
    const { clock, loop, frames } = createLoop();
    loop.start();
    loop.start();
    expect(clock.waiting).toBe(1);
    clock.tick(16);
    loop.stop();
    expect(clock.waiting).toBe(0);
    clock.tick(5000);
    expect(frames).toHaveLength(1);
    loop.start();
    clock.tick(5000);
    expect(frames[1]).toMatchObject({ dt: STEP });
  });

  test('a frame can stop the loop, and an error stops it', () => {
    const stopping = createLoop(() => stopping.loop.stop());
    stopping.loop.start();
    stopping.clock.tick(16);
    expect(stopping.clock.waiting).toBe(0);

    const failing = createLoop(() => {
      throw new Error('broken');
    });
    failing.loop.start();
    failing.clock.tick(16);
    expect(failing.loop.running).toBe(false);
    expect(failing.failures).toEqual([new Error('broken')]);
    expect(() => failing.loop.advance(STEP)).toThrow('broken');
  });

  test('frames at the same time are left out, and time does not run backwards', () => {
    const { clock, loop, frames } = createLoop();
    loop.start();
    clock.tick(16);
    clock.tick(0);
    expect(frames).toHaveLength(1);
    expect(clock.waiting).toBe(1);
    expect(() => loop.advance(-1)).toThrow(RangeError);
    expect(() => loop.advance(Number.NaN)).toThrow(RangeError);
  });
});

describe('a frame of the game', () => {
  test('goes from fixed updates and steps to updates and the picture', async () => {
    const log: string[] = [];
    class Logger extends Node2D {
      override onFixedUpdate(dt: number) {
        log.push(`fixed ${dt === STEP}`);
      }
      override onUpdate(dt: number) {
        log.push(`update ${dt}`);
        this.position.x += 1;
      }
    }
    const { game, world, renderer } = await startTestGame({
      scripts: { 'l.ts': Logger },
      images: { 'dot.png': [32, 32] },
      nodes: [{ name: 'L', script: { file: 'l.ts' }, sprite: { texture: 'dot.png' } }],
    });
    world.onStep = () => log.push('step');
    game.advance(0.04);
    expect(log).toEqual(['fixed true', 'step', 'fixed true', 'step', 'update 0.04']);
    expect(renderer.lastFrame.sprites[0]?.tx).toBe(1);
  });

  test('a fall takes the same time at each frame rate', async () => {
    const heights: number[] = [];
    for (const rate of [20, 60, 144]) {
      const { game } = await startTestGame({
        nodes: [{ name: 'Ball', body: { shapes: [{ kind: 'circle', radius: 1 }] } }],
      });
      for (let frame = 0; frame < rate; frame++) game.advance(1 / rate);
      heights.push(game.scene.find('Ball')!.position.y);
    }
    expect(heights[0]).toBeGreaterThan(4.8);
    expect(heights[1]).toBe(heights[0]);
    expect(heights[2]).toBe(heights[0]);
  });
});
