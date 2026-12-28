import type { PhysicsWorld } from '../physics/types.ts';
import type { Node2D } from './node.ts';

/** What scripts can use of the physics world: gravity, and rays that find nodes. */
export type ScenePhysics = Pick<PhysicsWorld<Node2D>, 'gravity' | 'raycast'>;

let running: ScenePhysics | null = null;

/** Makes `Physics` use this world. With several games on a page, each does it in its turn. */
export function bindPhysics(physics: ScenePhysics): void {
  running = physics;
}

export function unbindPhysics(physics: ScenePhysics): void {
  if (running === physics) running = null;
}

function current(): ScenePhysics {
  if (running === null) throw new Error('Physics can only be used while a game runs');
  return running;
}

/** The physics world of the running scene, the same as `this.scene.physics`. */
export const Physics: ScenePhysics = Object.freeze({
  /** m/s². Changing `x` or `y` changes it for all bodies. */
  get gravity() {
    return current().gravity;
  },
  /** The nearest solid shape on the line between two points, or null. */
  raycast: (...ray: Parameters<ScenePhysics['raycast']>) => current().raycast(...ray),
});
