import type { PhysicsWorld } from '../physics/types.ts';
import type { Node2D } from './node.ts';
import { current } from './running.ts';

/** What scripts can use of the physics world: gravity, and rays that find nodes. */
export type ScenePhysics = Pick<PhysicsWorld<Node2D>, 'gravity' | 'raycast'>;

const world = (): ScenePhysics => current('Physics').scenes.main.world;

/** The physics world of the running scene, the same as `Scenes.current.physics`. */
export const Physics: ScenePhysics = Object.freeze({
  /** m/s². Changing `x` or `y` changes it for all bodies. */
  get gravity() {
    return world().gravity;
  },
  /** The nearest solid shape on the line between two points, or null. */
  raycast: (...ray: Parameters<ScenePhysics['raycast']>) => world().raycast(...ray),
});
