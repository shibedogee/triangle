import type { Vec2 } from '../math.ts';

/** `static` never moves, `kinematic` moves only by its velocity, `dynamic` is moved by forces. */
export type BodyType = 'static' | 'kinematic' | 'dynamic';

/** Sizes and offsets are in meters and angles in radians, relative to the body. */
export type ShapeGeometry =
  | { readonly kind: 'box'; readonly width: number; readonly height: number }
  | { readonly kind: 'circle'; readonly radius: number }
  /** Upright. `height` is the full height, round ends included. */
  | { readonly kind: 'capsule'; readonly radius: number; readonly height: number }
  /** Convex, 3 to 8 points. */
  | { readonly kind: 'polygon'; readonly points: readonly (readonly [number, number])[] }
  /**
   * A line of one-sided segments for ground, at least 4 points. Going from left to right,
   * the solid side is below the line.
   */
  | {
      readonly kind: 'chain';
      readonly points: readonly (readonly [number, number])[];
      readonly loop?: boolean;
    };

export type ShapeDef = ShapeGeometry & {
  /** Center of the shape. Default [0, 0]. */
  readonly offset?: readonly [number, number];
  readonly angle?: number;
  /** kg/m². Default 1. */
  readonly density?: number;
  /** Default 0.4. */
  readonly friction?: number;
  /** 0 is no bounce, 1 a full one. Default 0. */
  readonly bounce?: number;
  /** Reports overlaps and lets everything pass through. Default false. */
  readonly trigger?: boolean;
  /** Collision category. Default "Default". */
  readonly category?: string;
  /** Categories this shape touches. Default all. Both shapes must accept each other. */
  readonly collidesWith?: readonly string[];
};

export interface BodyDef {
  /** Default `dynamic`. */
  readonly type?: BodyType;
  readonly shapes: readonly ShapeDef[];
  readonly fixedRotation?: boolean;
  /** Extra checks so that a small fast body can't pass through a moving one. */
  readonly bullet?: boolean;
  readonly gravityScale?: number;
  readonly linearDamping?: number;
  readonly angularDamping?: number;
  readonly canSleep?: boolean;
}

/** A position in meters and a rotation in radians, clockwise on screen (y points down). */
export interface Pose {
  x: number;
  y: number;
  rotation: number;
}

export interface Contact<T> {
  /** What was touched: the `owner` of the other body. */
  readonly other: T;
  readonly otherBody: Body<T>;
  /** Index into `shapes` of this body and of the other one. */
  readonly shape: number;
  readonly otherShape: number;
  /** Unit vector from this body towards the other. (0, 0) for triggers and when a contact ends. */
  readonly normal: Readonly<Vec2>;
  readonly isTrigger: boolean;
}

export type ContactListener<T> = (other: T, contact: Contact<T>) => void;

export interface Body<T> {
  /** The object the body belongs to. The engine uses the scene node. */
  readonly owner: T;
  readonly type: BodyType;
  /** False after `destroy()`. A destroyed body ignores every call. */
  readonly alive: boolean;
  /** Center in the world. Setting `x` or `y` teleports the body. */
  readonly position: Vec2;
  /** Radians. Setting it teleports the body. */
  rotation: number;
  /** m/s. `body.velocity.x = 5` works and wakes the body. */
  readonly velocity: Vec2;
  /** Radians per second. */
  angularVelocity: number;
  gravityScale: number;
  /** kg, from the shapes and their density. */
  readonly mass: number;
  awake: boolean;
  /** Newtons at the center of mass, for the next step. */
  applyForce(x: number, y: number): void;
  /** Newton seconds at the center of mass: changes the velocity at once by impulse / mass. */
  applyImpulse(x: number, y: number): void;
  applyTorque(torque: number): void;
  /** Moves the body at once. It is not drawn sliding between the two places. */
  teleport(x: number, y: number, rotation?: number): void;
  /** Where to draw the body: `alpha` 0 is the previous step, 1 the latest. */
  interpolate(alpha: number, out: Pose): void;
  /** Called when this body starts touching another. Returns a function that removes the listener. */
  onContact(listener: ContactListener<T>): () => void;
  /** Called when it stops touching, also when the other body is destroyed. */
  onContactEnd(listener: ContactListener<T>): () => void;
  destroy(): void;
}

export interface RayHit<T> {
  readonly other: T;
  readonly body: Body<T>;
  readonly shape: number;
  readonly x: number;
  readonly y: number;
  readonly normal: Readonly<Vec2>;
  /** Meters from the start of the ray. */
  readonly distance: number;
}

export interface PhysicsStats {
  bodies: number;
  awake: number;
  contacts: number;
  /** Time of the last step, in milliseconds, without the contact listeners. */
  stepMs: number;
}

export interface PhysicsWorldOptions {
  /** m/s². Default [0, 9.81]: y points down. */
  readonly gravity?: readonly [number, number];
  /** Solver passes per step. Default 4. */
  readonly subSteps?: number;
}

export interface PhysicsWorld<T> {
  readonly stats: Readonly<PhysicsStats>;
  /** m/s². Can be changed while the game runs. */
  readonly gravity: Vec2;
  createBody(def: BodyDef, owner: T, pose?: Partial<Pose>): Body<T>;
  /**
   * Advances the world by `dt` seconds, then calls the contact listeners. Listeners run after the
   * step, so they can create, move and destroy bodies.
   */
  step(dt: number): void;
  /** The nearest solid (not trigger) shape on the line, or null. */
  raycast(
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    collidesWith?: readonly string[],
  ): RayHit<T> | null;
  destroy(): void;
}
