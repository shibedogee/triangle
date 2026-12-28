import { readFileSync } from 'node:fs';
import { loadBox2D, type Box2D, type Box2DFlavor } from '@triangle/box2d';
import { describe } from 'vitest';
import type { Body, PhysicsWorldOptions, ShapeDef } from '../../src/physics/types.ts';
import { World } from '../../src/physics/world.ts';

export function load(flavor: Box2DFlavor): Promise<Box2D> {
  const file = new URL(`../../../box2d/dist/box2d-${flavor}.wasm`, import.meta.url);
  return loadBox2D({ flavor, bytes: new Uint8Array(readFileSync(file)) });
}

export const flavors = {
  simd: await load('simd'),
  scalar: await load('scalar'),
};

/** Runs the same tests on both builds of Box2D. Bodies are owned by their names. */
export function describePhysics(
  name: string,
  tests: (createWorld: (options?: PhysicsWorldOptions) => World<string>) => void,
): void {
  describe.each(['simd', 'scalar'] as const)(`${name} (%s)`, (flavor) => {
    tests((options) => new World<string>(flavors[flavor], options));
  });
}

export const dt = 1 / 60;

export function run(world: World<string>, steps: number): void {
  for (let i = 0; i < steps; i++) world.step(dt);
}

export const box: ShapeDef = { kind: 'box', width: 1, height: 1 };
export const ball: ShapeDef = { kind: 'circle', radius: 0.5 };

/** Static, 20 m wide, with its top at y = 0. */
export function addGround(world: World<string>, options: Partial<ShapeDef> = {}): Body<string> {
  const shape = { kind: 'box', width: 20, height: 1, ...options } as ShapeDef;
  return world.createBody({ type: 'static', shapes: [shape] }, 'ground', { y: 0.5 });
}

/** Writes down what the contact listeners of the bodies are told. */
export function record(log: string[], ...bodies: Body<string>[]): void {
  for (const body of bodies) {
    body.onContact((other) => log.push(`${body.owner} + ${other}`));
    body.onContactEnd((other) => log.push(`${body.owner} - ${other}`));
  }
}
