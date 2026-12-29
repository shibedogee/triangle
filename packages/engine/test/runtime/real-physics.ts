import type { PhysicsWorld, PhysicsWorldOptions } from '../../src/physics/types.ts';
import { World } from '../../src/physics/world.ts';
import type { Node2D } from '../../src/runtime/node.ts';
import { load } from '../physics/helpers.ts';

const box2d = await load('simd');

/** For `startTestGame`: Box2D instead of the fake world. */
export const createPhysicsWorld = async (options: PhysicsWorldOptions): Promise<PhysicsWorld<Node2D>> =>
  new World<Node2D>(box2d, options);
