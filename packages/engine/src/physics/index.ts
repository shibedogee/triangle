import { loadBox2D, type Box2D } from '@triangle/box2d';
import type { PhysicsWorld, PhysicsWorldOptions } from './types.ts';
import { World } from './world.ts';

export type * from './types.ts';

let box2d: Promise<Box2D> | undefined;

/** The first call loads Box2D, with `load` where it isn't beside the engine on a web server. All worlds share that one copy. */
export async function createPhysicsWorld<T>(
  options: PhysicsWorldOptions = {},
  load: () => Promise<Box2D> = loadBox2D,
): Promise<PhysicsWorld<T>> {
  return (await loadPhysics<T>(load))(options);
}

/** Makes worlds without waiting, once Box2D is loaded. */
export async function loadPhysics<T>(load: () => Promise<Box2D> = loadBox2D): Promise<(options: PhysicsWorldOptions) => PhysicsWorld<T>> {
  box2d ??= load().catch((error: unknown) => {
    // Let the next call try again.
    box2d = undefined;
    throw error;
  });
  const loaded = await box2d;
  return (options) => new World<T>(loaded, options);
}
