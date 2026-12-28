import { loadBox2D, type Box2D } from '@triangle/box2d';
import type { PhysicsWorld, PhysicsWorldOptions } from './types.ts';
import { World } from './world.ts';

export type * from './types.ts';

let box2d: Promise<Box2D> | undefined;

/** The first call loads Box2D. All worlds share that one copy. */
export async function createPhysicsWorld<T>(
  options: PhysicsWorldOptions = {},
): Promise<PhysicsWorld<T>> {
  box2d ??= loadBox2D().catch((error: unknown) => {
    // Let the next call try again.
    box2d = undefined;
    throw error;
  });
  return new World<T>(await box2d, options);
}
