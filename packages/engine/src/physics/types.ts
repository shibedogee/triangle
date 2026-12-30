import type { Point, Rect, Vec2 } from '../math.ts';

/** `static` never moves, `kinematic` moves only by its velocity, `dynamic` is moved by forces. */
export type BodyType = 'static' | 'kinematic' | 'dynamic';

/** Sizes and offsets are in meters and angles in radians, relative to the body. */
export type ShapeGeometry =
  | { readonly kind: 'box'; readonly width: number; readonly height: number }
  | { readonly kind: 'circle'; readonly radius: number }
  /** Upright. `height` is the full height, round ends included. */
  | { readonly kind: 'capsule'; readonly radius: number; readonly height: number }
  /**
   * At least 3 points, in order around it. The line must not cross itself, but can have dents: Box2D gets
   * convex pieces then, which count as one shape. In a query it has to be convex, with up to 8 points.
   */
  | { readonly kind: 'polygon'; readonly points: readonly (readonly [number, number])[] }
  /**
   * A line of one-sided segments for ground. Going from left to right,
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
  /** Slows down rolling. 0 to 1, default 0. */
  readonly rollingResistance?: number;
  /**
   * Moves what touches it, like a conveyor belt, in m/s. Default 0. Above 0 goes clockwise around
   * the shape: to the right on its top.
   */
  readonly surfaceSpeed?: number;
  /** Reports overlaps and lets everything pass through. Default false. */
  readonly trigger?: boolean;
  /** Can be jumped through from below and stood on from above. Default false. */
  readonly oneWay?: boolean;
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

/** One shape of a body. Changes count from the next step on. */
export interface Shape<T> {
  readonly body: Body<T>;
  readonly kind: ShapeGeometry['kind'];
  readonly trigger: boolean;
  readonly oneWay: boolean;
  friction: number;
  bounce: number;
  /** kg/m². Changes the mass of the body. */
  density: number;
  /** m/s. */
  surfaceSpeed: number;
  category: string;
  /** Null is all. */
  collidesWith: readonly string[] | null;
  /** Around the shape, in meters from the body. The last point is the first again, except of an open chain. */
  readonly outline: readonly Readonly<Vec2>[];
  /** Whether a point in the world is inside. A chain has no inside. */
  contains(x: number, y: number): boolean;
  /** The point of the shape that is nearest to a place in the world. */
  nearest(x: number, y: number): Vec2;
  /** Takes the shape off its body. */
  destroy(): void;
}

export interface Contact<T> {
  /** What was touched: the `owner` of the other body. */
  readonly other: T;
  readonly otherBody: Body<T>;
  /** Index into `shapes` of this body and of the other one. -1 if the shape is gone already. */
  readonly shape: number;
  readonly otherShape: number;
  /** Unit vector from this body towards the other. (0, 0) for triggers and when a contact ends. */
  readonly normal: Readonly<Vec2>;
  readonly isTrigger: boolean;
}

export type ContactListener<T> = (other: T, contact: Contact<T>) => void;

export interface Hit<T> extends Contact<T> {
  /** Where, in the world. */
  readonly point: Readonly<Vec2>;
  /** How fast they came together, in m/s. */
  readonly speed: number;
}

export type HitListener<T> = (other: T, hit: Hit<T>) => void;

export interface Body<T> {
  /** The object the body belongs to. The engine uses the scene node. */
  readonly owner: T;
  type: BodyType;
  /** False after `destroy()`. A destroyed body ignores every call. */
  readonly alive: boolean;
  /** In the order of the definition. */
  readonly shapes: readonly Shape<T>[];
  addShape(def: ShapeDef): Shape<T>;
  /** Those that hold it, in the order in which they were made. */
  readonly joints: readonly Joint<T>[];

  /** Center in the world. Setting `x` or `y` teleports the body. */
  readonly position: Vec2;
  /** Radians. Setting it teleports the body. */
  rotation: number;
  /** m/s. `body.velocity.x = 5` works and wakes the body. */
  readonly velocity: Vec2;
  /** Radians per second. */
  angularVelocity: number;
  /** How fast a point of the body moves, turning included. The point is in the world. */
  velocityAt(x: number, y: number): Vec2;
  /** Moves the body at once. It is not drawn sliding between the two places. */
  teleport(x: number, y: number, rotation?: number): void;
  /** Sets the velocity that brings the body to a place by the next step. */
  moveTo(x: number, y: number, rotation?: number): void;

  /** kg, from the shapes and their density. */
  readonly mass: number;
  /** In the world. */
  readonly centerOfMass: Vec2;
  gravityScale: number;
  linearDamping: number;
  angularDamping: number;
  fixedRotation: boolean;
  bullet: boolean;
  awake: boolean;
  /** False takes the body out of the world without destroying it. Its node goes along with the one above it. */
  enabled: boolean;

  /** Newtons at the center of mass, for the next step. */
  applyForce(x: number, y: number): void;
  /** A force at a point in the world, which can also turn the body. */
  applyForceAt(x: number, y: number, pointX: number, pointY: number): void;
  /** Newton seconds at the center of mass: changes the velocity at once by impulse / mass. */
  applyImpulse(x: number, y: number): void;
  applyImpulseAt(x: number, y: number, pointX: number, pointY: number): void;
  /** Newton meters, for the next step. */
  applyTorque(torque: number): void;
  /** Changes the angular velocity at once. */
  applyAngularImpulse(impulse: number): void;
  /** Lets the body float for the next step, in water that starts at the height `surfaceY`. */
  applyBuoyancy(surfaceY: number, density: number, flowX?: number): void;
  /** Blows on the body for the next step, with a wind in m/s. */
  applyWind(x: number, y: number, drag?: number, lift?: number): void;

  /** What it touches now, triggers included. Each once. */
  readonly touching: readonly T[];
  /** Around all shapes, in the world. */
  readonly bounds: Rect;
  /** Where to draw the body: `alpha` 0 is the previous step, 1 the latest. */
  interpolate(alpha: number, out: Pose): void;
  /** Called when this body starts touching another. Returns a function that removes the listener. */
  onContact(listener: ContactListener<T>): () => void;
  /** Called when it stops touching, also when the other body is destroyed. */
  onContactEnd(listener: ContactListener<T>): () => void;
  /** Called when it hits another faster than the world's `hitSpeed`. */
  onHit(listener: HitListener<T>): () => void;
  destroy(): void;
}

/** Which shapes a question is about. `B` is what stands for a body. */
export interface QueryFilter<B> {
  /** Only shapes of these categories. Default all. */
  readonly collidesWith?: readonly string[];
  /** Leaves out this one. */
  readonly ignore?: B | null;
  /** Also finds triggers. Default false. */
  readonly triggers?: boolean;
}

export interface RayHit<T> {
  readonly other: T;
  readonly body: Body<T>;
  /** Index into `shapes` of that body. */
  readonly shape: number;
  readonly x: number;
  readonly y: number;
  /** Out of the surface. (0, 0) when a moved shape starts inside another one. */
  readonly normal: Readonly<Vec2>;
  /** Meters from the start. */
  readonly distance: number;
}

/** Without one a joint is stiff. */
export interface Spring {
  readonly hertz: number;
  /** 0 swings for ever, 1 comes to rest without swinging. Default 0.5. */
  readonly damping?: number;
}

export type Limits = readonly [min: number, max: number];

interface JointBase<B> {
  readonly a: B;
  /** Null ties `a` to the world. */
  readonly b: B | null;
  /** Relative to `a`. Default its center. */
  readonly anchorA?: Point;
  /**
   * Relative to `b`. Default the same place in the world as `anchorA`, and for a `distance` joint
   * the center of `b`.
   */
  readonly anchorB?: Point;
  /** Whether the two bodies collide with each other. Default false. */
  readonly collide?: boolean;
  /** Newtons. Default never. */
  readonly breakForce?: number;
}

/** `B` is what stands for a body. */
export type JointDef<B> = JointBase<B> &
  (
    | {
        readonly kind: 'revolute';
        readonly limits?: Limits;
        readonly motor?: { readonly speed: number; readonly maxTorque: number };
        readonly spring?: Spring;
      }
    | {
        readonly kind: 'distance';
        /** Default the distance at the start. */
        readonly length?: number;
        readonly limits?: Limits;
        readonly spring?: Spring;
      }
    | {
        readonly kind: 'prismatic';
        /** Relative to `a`. */
        readonly axis: Point;
        readonly limits?: Limits;
        readonly motor?: { readonly speed: number; readonly maxForce: number };
        readonly spring?: Spring;
      }
    | { readonly kind: 'weld'; readonly spring?: Spring }
    | {
        readonly kind: 'wheel';
        /** Relative to `a`. Default straight up. */
        readonly axis?: Point;
        readonly limits?: Limits;
        readonly motor?: { readonly speed: number; readonly maxTorque: number };
        readonly spring?: Spring;
      }
    | {
        readonly kind: 'mouse';
        /** In the world. */
        readonly target: Point;
        /** Newtons. Default 100 times the weight of the body. */
        readonly maxForce?: number;
        readonly spring?: Spring;
      }
  );

export interface Joint<T> {
  readonly kind: JointDef<T>['kind'];
  readonly a: T;
  /** Null for the world. */
  readonly b: T | null;
  /** False once it is broken or destroyed, also because one of the bodies is gone. */
  readonly alive: boolean;
  /**
   * An angle, a length or a way along a line. It says where `b` is as seen from `a`, and where `a`
   * is in the world when there is no `b`. Angles and ways are 0 at the start.
   */
  readonly value: number;
  /** Newtons that it had to hold in the last step. */
  readonly force: number;
  /** Where it holds `a` and `b` now, in the world. Without `b`, the second one stays where it is. */
  readonly ends: readonly [a: Readonly<Vec2>, b: Readonly<Vec2>];
  motorSpeed: number;
  limits: Limits | null;
  length: number;
  setTarget(x: number, y: number): void;
  onBreak(listener: () => void): () => void;
  destroy(): void;
}

export interface MoverDef {
  /** Meters. Default 0.4. */
  readonly radius?: number;
  /** Full height in meters, round ends included. Default 1.6. */
  readonly height?: number;
  /** The steepest ground it can stand on, in radians. Default 0.8. */
  readonly maxSlope?: number;
  /** How far it is pulled down to stay on the ground, in meters. Default 0.1. */
  readonly snap?: number;
  /** Categories that stop it. Default all. */
  readonly collidesWith?: readonly string[];
}

/** An upright capsule that goes where it is told and slides along what is in the way. */
export interface Mover<T> {
  readonly grounded: boolean;
  readonly onWall: boolean;
  readonly onCeiling: boolean;
  /** What it stands on. */
  readonly ground: T | null;
  /** Straight out of the ground, or (0, 0). */
  readonly groundNormal: Readonly<Vec2>;
  /**
   * Moves `position` by `velocity * dt` as far as it can go, and leaves in `velocity` what is left
   * of it. `ignore` is a body that is never in the way.
   */
  move(position: Vec2, velocity: Vec2, dt: number, ignore?: Body<T> | null): void;
  /** Drops down through the one-way platform that it stands on. */
  dropThrough(): void;
}

export interface ExplosionDef {
  readonly position: Point;
  /** Bodies this near get the full push. */
  readonly radius: number;
  /** How much farther out the push fades to nothing. Default 0. */
  readonly falloff?: number;
  /** Newton seconds per meter of the side that faces the explosion. Negative pulls. */
  readonly impulse: number;
  /** Categories that are pushed. Default all. */
  readonly collidesWith?: readonly string[];
}

/** Where the outlines of shapes are drawn. `Drawing` is one. */
export interface OutlineTarget {
  line(points: readonly Vec2[], style: { readonly stroke: number; readonly lineWidth: number }): unknown;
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
  /** For the game loop, which leaves out the steps of a paused world. */
  paused: boolean;
  /** How fast bodies have to hit each other for `onHit`, in m/s. Default 1. */
  hitSpeed: number;
  createBody(def: BodyDef, owner: T, pose?: Partial<Pose>): Body<T>;
  /**
   * Moves a body from another world into this one, as it is. Its joints end, and what it touched
   * is told so.
   */
  adopt(body: Body<T>): void;
  createMover(def: MoverDef): Mover<T>;
  /**
   * Advances the world by `dt` seconds, then calls the listeners. Listeners run after the step, so
   * they can create, move and destroy bodies.
   */
  step(dt: number): void;
  /** The nearest shape on the line between two points, or null. */
  raycast(fromX: number, fromY: number, toX: number, toY: number, filter?: QueryFilter<Body<T>>): RayHit<T> | null;
  /** Every shape on the line, the nearest first. */
  raycastAll(fromX: number, fromY: number, toX: number, toY: number, filter?: QueryFilter<Body<T>>): RayHit<T>[];
  /** Moves a shape along a line and returns what it hits first, or null. */
  castShape(
    shape: ShapeGeometry,
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    filter?: QueryFilter<Body<T>>,
  ): RayHit<T> | null;
  /** The owners of the bodies at a point, each once. */
  nodesAt(x: number, y: number, filter?: QueryFilter<Body<T>>): T[];
  nodesInCircle(x: number, y: number, radius: number, filter?: QueryFilter<Body<T>>): T[];
  /** `x` and `y` are the center. */
  nodesInBox(x: number, y: number, width: number, height: number, filter?: QueryFilter<Body<T>>): T[];
  /** Connects two bodies. The joint ends with either of them. */
  join(def: JointDef<Body<T>>): Joint<T>;
  explode(def: ExplosionDef): void;
  /** Draws the outlines of all shapes. */
  draw(target: OutlineTarget, lineWidth: number): void;
  destroy(): void;
}
