import type { Vec2 } from '../math.ts';
import type {
  Body,
  ExplosionDef,
  Joint,
  JointDef,
  PhysicsWorld,
  QueryFilter,
  RayHit,
  ShapeGeometry,
} from '../physics/types.ts';
import type { Node2D } from './node.ts';
import { stateOf } from './node.ts';
import { current } from './running.ts';

type Filter = QueryFilter<Node2D>;

/** What scripts can use of a physics world. Nodes stand for their bodies in it. */
export interface ScenePhysics {
  /** m/s². Changing `x` or `y` changes it for all bodies. */
  readonly gravity: Vec2;
  /** Stops physics and `onFixedUpdate` while the rest of the game goes on. */
  paused: boolean;
  /** How fast bodies have to hit each other for `onHit`, in m/s. Default 1. */
  hitSpeed: number;
  /** The nearest solid shape on the line between two points, or null. */
  raycast(fromX: number, fromY: number, toX: number, toY: number, filter?: Filter): RayHit<Node2D> | null;
  /** Everything on the line, the nearest first. */
  raycastAll(fromX: number, fromY: number, toX: number, toY: number, filter?: Filter): RayHit<Node2D>[];
  /** Moves a circle, capsule, box or polygon along a line and returns the first hit, or null. */
  castShape(
    shape: ShapeGeometry,
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    filter?: Filter,
  ): RayHit<Node2D> | null;
  /** The nodes whose bodies are at a point. */
  nodesAt(x: number, y: number, filter?: Filter): Node2D[];
  /** The nodes whose bodies touch a circle. */
  nodesInCircle(x: number, y: number, radius: number, filter?: Filter): Node2D[];
  /** The nodes whose bodies touch a rectangle. `x` and `y` are its center. */
  nodesInBox(x: number, y: number, width: number, height: number, filter?: Filter): Node2D[];
  /** Connects two bodies. The joint ends with either of them. */
  join(def: JointDef<Node2D>): Joint<Node2D>;
  /** Pushes everything near a point away from it. */
  explode(def: ExplosionDef): void;
}

/** The physics of one scene, for scripts. */
export function physicsOf(world: PhysicsWorld<Node2D>): ScenePhysics {
  const bodies = (filter: Filter | undefined): QueryFilter<Body<Node2D>> | undefined => {
    if (filter === undefined || !filter.ignore) return filter as QueryFilter<never> | undefined;
    // A node without a body is never in the way.
    return { ...filter, ignore: stateOf(filter.ignore).body };
  };
  return Object.freeze({
    gravity: world.gravity,
    get paused() {
      return world.paused;
    },
    set paused(value) {
      world.paused = value;
    },
    get hitSpeed() {
      return world.hitSpeed;
    },
    set hitSpeed(value) {
      world.hitSpeed = value;
    },
    raycast: (fromX, fromY, toX, toY, filter) => world.raycast(fromX, fromY, toX, toY, bodies(filter)),
    raycastAll: (fromX, fromY, toX, toY, filter) => world.raycastAll(fromX, fromY, toX, toY, bodies(filter)),
    castShape: (shape, fromX, fromY, toX, toY, filter) =>
      world.castShape(shape, fromX, fromY, toX, toY, bodies(filter)),
    nodesAt: (x, y, filter) => world.nodesAt(x, y, bodies(filter)),
    nodesInCircle: (x, y, radius, filter) => world.nodesInCircle(x, y, radius, bodies(filter)),
    nodesInBox: (x, y, width, height, filter) => world.nodesInBox(x, y, width, height, bodies(filter)),
    join: (def) => world.join({ ...def, a: def.a.body, b: def.b?.body ?? null }),
    explode: (def) => world.explode(def),
  } satisfies ScenePhysics);
}

const scene = (): ScenePhysics => current('Physics').scenes.current.physics;

/** The physics of the scene that is running, the same as `Scenes.current.physics`. */
export const Physics: ScenePhysics = Object.freeze({
  get gravity() {
    return scene().gravity;
  },
  get paused() {
    return scene().paused;
  },
  set paused(value) {
    scene().paused = value;
  },
  get hitSpeed() {
    return scene().hitSpeed;
  },
  set hitSpeed(value) {
    scene().hitSpeed = value;
  },
  raycast: (...ray) => scene().raycast(...ray),
  raycastAll: (...ray) => scene().raycastAll(...ray),
  castShape: (...cast) => scene().castShape(...cast),
  nodesAt: (...query) => scene().nodesAt(...query),
  nodesInCircle: (...query) => scene().nodesInCircle(...query),
  nodesInBox: (...query) => scene().nodesInBox(...query),
  join: (def) => scene().join(def),
  explode: (def) => scene().explode(def),
} satisfies ScenePhysics);
