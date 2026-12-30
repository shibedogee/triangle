import type { CategoryName } from './names.js';
import type { Node2D } from './node.js';
import type { Point, Rect, Vec2 } from './math.js';
import type { Unsubscribe } from './events.js';

/** `static` never moves, `kinematic` moves only by its velocity, `dynamic` is moved by forces. */
export type BodyType = 'static' | 'kinematic' | 'dynamic';

/** The form of a shape. Sizes and offsets are in meters, relative to the body. */
export type ShapeGeometry =
  | { readonly kind: 'box'; readonly width: number; readonly height: number }
  | { readonly kind: 'circle'; readonly radius: number }
  /** Upright. `height` is the full height, round ends included. */
  | { readonly kind: 'capsule'; readonly radius: number; readonly height: number }
  /**
   * At least 3 points, in order around it. The line must not cross itself, but can have dents: the shape
   * still counts as one. In a query, such as `Physics.overlap`, it has to be convex, with up to 8 points.
   */
  | { readonly kind: 'polygon'; readonly points: readonly (readonly [number, number])[] }
  /**
   * A line of one-sided segments for ground: at least 2 points, or 3 for a loop. Going from left
   * to right, the solid side is below the line. It has no inside.
   */
  | {
      readonly kind: 'chain';
      readonly points: readonly (readonly [number, number])[];
      readonly loop?: boolean;
    };

/** A shape of a body: its form and what it is made of. */
export type ShapeDef = ShapeGeometry & {
  /** Center of the shape. Default [0, 0]. */
  readonly offset?: readonly [number, number];
  /** Radians. Default 0. */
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
  /** Can be jumped through from below and stood on from above. Not for triggers. Default false. */
  readonly oneWay?: boolean;
  /** Collision category. Default "Default". */
  readonly category?: CategoryName;
  /** Categories this shape touches. Default all. Both shapes must accept each other. */
  readonly collidesWith?: readonly CategoryName[];
};

/** What a body is made from. */
export interface BodyDef {
  /** Default `dynamic`. */
  readonly type?: BodyType;
  /** At least one. */
  readonly shapes: readonly ShapeDef[];
  /** Keeps the body from turning. Default false. */
  readonly fixedRotation?: boolean;
  /** Extra checks so that a small fast body can't pass through a moving one. Default false. */
  readonly bullet?: boolean;
  /** 0 floats, 2 falls twice as strongly. Default 1. */
  readonly gravityScale?: number;
  /** Slows down movement, as air does. Default 0. */
  readonly linearDamping?: number;
  /** Slows down turning. Default 0. */
  readonly angularDamping?: number;
  /** Lets a body that rests stop being computed until something touches it. Default true. */
  readonly canSleep?: boolean;
  /** What holds it, as `Physics.join` does. */
  readonly joints?: readonly BodyJointDef[];
}

/** One shape of a body in the running game. Changes count from the next physics step on. */
export interface Shape {
  /** The body it belongs to. */
  readonly body: Body;
  /** Its form. */
  readonly kind: ShapeGeometry['kind'];
  /** Whether it lets everything through. Can't be changed later. */
  readonly trigger: boolean;
  /** Whether it lets things through from below. Can't be changed later. */
  readonly oneWay: boolean;
  /** 0 is ice. */
  friction: number;
  /** 0 is no bounce, 1 a full one. */
  bounce: number;
  /** kg/m². Changes the mass of the body. */
  density: number;
  /** In m/s, like a conveyor belt. Above 0 goes to the right on the top. */
  surfaceSpeed: number;
  /** The shape's collision category. */
  category: CategoryName;
  /** The categories it touches, or null for all. */
  collidesWith: readonly CategoryName[] | null;
  /**
   * The points around it, in meters from the body, to draw it. The last point is the first again,
   * except for a chain without `loop`.
   */
  readonly outline: readonly Readonly<Vec2>[];
  /** Whether a point in the world is inside. A chain has no inside. */
  contains(x: number, y: number): boolean;
  /** The point of the shape that is nearest to a place in the world. */
  nearest(x: number, y: number): Vec2;
  /** Takes the shape off its body. */
  destroy(): void;
}

/** Two bodies that touch, seen from one of them. */
export interface Contact {
  /** The node that was touched. */
  readonly other: Node2D;
  /** The body that was touched. */
  readonly otherBody: Body;
  /** Index into `shapes` of this body, or -1 if the shape is gone already. */
  readonly shape: number;
  /** Index into `shapes` of the other body, or -1 if the shape is gone already. */
  readonly otherShape: number;
  /**
   * Unit vector from this body towards the other: (0, 1) means that it stands on the other one.
   * (0, 0) for triggers and when a contact ends.
   */
  readonly normal: Readonly<Vec2>;
  /** Whether one of the two shapes is a trigger. */
  readonly isTrigger: boolean;
}

/** Called when bodies start or stop touching. */
export type ContactListener = (other: Node2D, contact: Contact) => void;

/** How hard two bodies hit each other. */
export interface Hit extends Contact {
  /** Where, in the world. */
  readonly point: Readonly<Vec2>;
  /** How fast they came together, in m/s. */
  readonly speed: number;
}

/** A body in the physics world. It moves its node. */
export interface Body {
  /** The node that the body belongs to. */
  readonly owner: Node2D;
  /** How it moves. */
  type: BodyType;
  /** False after `destroy()`. A destroyed body ignores every call. */
  readonly alive: boolean;
  /** Its shapes, in the order of the definition. */
  readonly shapes: readonly Shape[];
  /** Adds a shape. */
  addShape(def: ShapeDef): Shape;
  /** Those that hold it: first the ones of its definition, in their order. */
  readonly joints: readonly Joint[];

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
  /**
   * Sets the velocity that brings the body to a place by the next step. For lifts and doors:
   * unlike a teleport, it pushes and carries what it touches.
   */
  moveTo(x: number, y: number, rotation?: number): void;

  /** kg, from the shapes and their density. */
  readonly mass: number;
  /** The point it turns around, in the world. */
  readonly centerOfMass: Readonly<Vec2>;
  /** 0 floats, 2 falls twice as strongly. */
  gravityScale: number;
  /** Slows down movement, as air does. */
  linearDamping: number;
  /** Slows down turning. */
  angularDamping: number;
  /** Keeps the body from turning. */
  fixedRotation: boolean;
  /** Extra checks so that a small fast body can't pass through a moving one. */
  bullet: boolean;
  /** False while the body rests and isn't computed. */
  awake: boolean;
  /**
   * False takes the body out of the world without destroying it. The node then goes along with the
   * one above it, and scripts and timelines can move it. A character can go limp this way: the
   * bodies of its arms and legs are in the world only as long as it does.
   */
  enabled: boolean;

  /** Newtons at the center of mass, for the next step. Call it in `onFixedUpdate`. */
  applyForce(x: number, y: number): void;
  /** A force at a point in the world, which can also turn the body. */
  applyForceAt(x: number, y: number, pointX: number, pointY: number): void;
  /** Newton seconds at the center of mass: changes the velocity at once by impulse / mass. */
  applyImpulse(x: number, y: number): void;
  /** An impulse at a point in the world, which can also turn the body. */
  applyImpulseAt(x: number, y: number, pointX: number, pointY: number): void;
  /** Newton meters, for the next step. Positive turns clockwise on screen. */
  applyTorque(torque: number): void;
  /** Changes the angular velocity at once. */
  applyAngularImpulse(impulse: number): void;
  /**
   * Lets the body float for the next step. `surfaceY` is the height of the water. A body with a
   * lower density than `density` swims. `flowX` is the speed of the water.
   */
  applyBuoyancy(surfaceY: number, density: number, flowX?: number): void;
  /** Blows on the body for the next step. The wind is in m/s. */
  applyWind(x: number, y: number, drag?: number, lift?: number): void;

  /** The nodes that it touches now, triggers included. */
  readonly touching: readonly Node2D[];
  /** The rectangle around all shapes, in the world. */
  readonly bounds: Rect;
  /** Called when this body starts touching another. */
  onContact(listener: ContactListener): Unsubscribe;
  /** Called when it stops touching, also when the other body is destroyed. */
  onContactEnd(listener: ContactListener): Unsubscribe;
  /** Called when it hits another faster than `Physics.hitSpeed`, for sounds and damage. */
  onHit(listener: (other: Node2D, hit: Hit) => void): Unsubscribe;
  /** Takes the body out of the world. The node stays. */
  destroy(): void;
}

/** What a `Mover` is made from. */
export interface MoverDef {
  /** Meters. Default 0.4. */
  readonly radius?: number;
  /** Full height in meters, round ends included. Default 1.6. */
  readonly height?: number;
  /** The steepest ground it can stand on, in radians. Default 0.8, which is about 45°. */
  readonly maxSlope?: number;
  /** How far it is pulled down to stay on the ground when walking downhill. Default 0.1 m. */
  readonly snap?: number;
  /** Categories that stop it. Default all. */
  readonly collidesWith?: readonly CategoryName[];
}

/**
 * Moves a character that goes exactly where the script says and is only stopped by walls, slopes
 * and ground. Forces and other bodies don't push it. For a character that is pushed, use a `Body`.
 *
 *     onFixedUpdate(dt) {
 *       this.velocity.y += 25 * dt;
 *       if (this.mover.grounded && Input.pressed('jump')) this.velocity.y = -9;
 *       this.mover.move(this.velocity, dt);
 *     }
 */
export interface Mover {
  /**
   * Moves by `velocity * dt` and slides along what is in the way. `velocity` is changed to what
   * is left of it, so it becomes 0 against a wall. Call it in `onFixedUpdate`.
   */
  move(velocity: Vec2, dt: number): void;
  /** Whether it stood on something after the last move. */
  readonly grounded: boolean;
  /** Whether it touched a wall. */
  readonly onWall: boolean;
  /** Whether it touched a ceiling. */
  readonly onCeiling: boolean;
  /** The node it stands on, or null. It is carried along by moving ground. */
  readonly ground: Node2D | null;
  /** Points straight out of the ground, or (0, 0) in the air. */
  readonly groundNormal: Readonly<Vec2>;
  /** Drops down through a one-way platform that it stands on. */
  dropThrough(): void;
}

/** Which shapes a question to the physics world is about. */
export interface QueryFilter {
  /** Only shapes of these categories. Default all. */
  readonly collidesWith?: readonly CategoryName[];
  /** Leaves out the body of this node, mostly the one that asks. */
  readonly ignore?: Node2D | null;
  /** Also finds triggers. Default false. */
  readonly triggers?: boolean;
}

/** Where a ray or a moved shape hit something. */
export interface RayHit {
  /** The node that was hit. */
  readonly other: Node2D;
  /** The body that was hit. */
  readonly body: Body;
  /** Index into `shapes` of that body. */
  readonly shape: number;
  /** Where, in the world. */
  readonly x: number;
  /** Where, in the world. */
  readonly y: number;
  /** Unit vector out of the surface that was hit. (0, 0) if a moved shape starts inside it. */
  readonly normal: Readonly<Vec2>;
  /** Meters from the start. */
  readonly distance: number;
}

/** A spring in a joint. Without one the joint is stiff. */
export interface Spring {
  /** How often it swings per second. Higher is stiffer. */
  readonly hertz: number;
  /** 0 swings for ever, 1 comes to rest without swinging. Default 0.5. */
  readonly damping?: number;
}

/** What all joints have. Points are in meters, relative to each body. */
interface JointBase {
  /** One node with a body. */
  readonly a: Node2D;
  /** The other node with a body. Null ties `a` to the world. */
  readonly b: Node2D | null;
  /** Where the joint holds `a`. Default its center. */
  readonly anchorA?: Point;
  /**
   * Where the joint holds `b`. Default the same place in the world as `anchorA`, and for a
   * `distance` joint the center of `b`. Without `b` it is a place in the world, which a `distance`
   * joint has to give.
   */
  readonly anchorB?: Point;
  /** Whether the two bodies collide with each other. Default false. */
  readonly collide?: boolean;
  /** The joint breaks when it has to hold more than this many newtons. Default never. */
  readonly breakForce?: number;
}

/**
 * A connection between two bodies.
 *
 * A motor and `value` say how `b` moves as seen from `a`, or how `a` moves in the world if there is
 * no `b`. A motor that is strong enough pushes past the limits.
 *
 * - `revolute`: a hinge. Limits are in radians, from -3.1 to 3.1, and the motor in radians per
 *   second.
 * - `distance`: a rod, rope or spring between two points.
 * - `prismatic`: slides along a line, such as a lift.
 * - `weld`: holds two bodies together, or bends a little with a spring.
 * - `wheel`: a wheel with suspension along a line.
 * - `mouse`: pulls a point of `a` to a place that a script moves, for dragging things.
 */
export type JointDef = JointBase &
  (
    | {
        readonly kind: 'revolute';
        readonly limits?: readonly [min: number, max: number];
        readonly motor?: { readonly speed: number; readonly maxTorque: number };
        readonly spring?: Spring;
      }
    | {
        readonly kind: 'distance';
        /** Default the distance at the start. */
        readonly length?: number;
        /** A rope is `[0, length]`. */
        readonly limits?: readonly [min: number, max: number];
        readonly spring?: Spring;
      }
    | {
        readonly kind: 'prismatic';
        /** Direction of the line, relative to `a`. */
        readonly axis: Point;
        readonly limits?: readonly [min: number, max: number];
        readonly motor?: { readonly speed: number; readonly maxForce: number };
        readonly spring?: Spring;
      }
    | { readonly kind: 'weld'; readonly spring?: Spring }
    | {
        readonly kind: 'wheel';
        /** Direction of the suspension, relative to `a`. Default straight up. */
        readonly axis?: Point;
        readonly limits?: readonly [min: number, max: number];
        readonly motor?: { readonly speed: number; readonly maxTorque: number };
        readonly spring?: Spring;
      }
    | {
        readonly kind: 'mouse';
        /** Where to pull it, in the world. */
        readonly target: Point;
        /** The strongest pull in newtons. Default 100 times the weight of the body. */
        readonly maxForce?: number;
        readonly spring?: Spring;
      }
  );

/** What all joints of a `BodyDef` have. */
interface BodyJointBase {
  /** The name of the other node with a body, looked for from this one on. Without it, the world holds the node. */
  readonly b?: string;
  /** Where the joint holds this node, in meters from it. Default its center. */
  readonly anchorA?: readonly [x: number, y: number];
  /**
   * Where the joint holds `b`, in meters from it. Default the same place in the world as `anchorA`,
   * and for a `distance` joint the center of `b`. Without `b` it is a place in the world, in meters
   * from where this node starts, which a `distance` joint has to give.
   */
  readonly anchorB?: readonly [x: number, y: number];
  /** Whether the two bodies collide with each other. Default false. */
  readonly collide?: boolean;
  /** The joint breaks when it has to hold more than this many newtons. Default never. */
  readonly breakForce?: number;
}

/**
 * A joint in a scene or prefab, at the body that it holds. It is what `Physics.join` takes, with the
 * name of a node for `b`. `body.joints` has it in the running game.
 */
export type BodyJointDef = BodyJointBase &
  (
    | {
        readonly kind: 'revolute';
        readonly limits?: readonly [min: number, max: number];
        readonly motor?: { readonly speed: number; readonly maxTorque: number };
        readonly spring?: Spring;
      }
    | {
        readonly kind: 'distance';
        /** Default the distance at the start. */
        readonly length?: number;
        /** A rope is `[0, length]`. */
        readonly limits?: readonly [min: number, max: number];
        readonly spring?: Spring;
      }
    | {
        readonly kind: 'prismatic';
        /** Direction of the line, as seen from the node. */
        readonly axis: readonly [x: number, y: number];
        readonly limits?: readonly [min: number, max: number];
        readonly motor?: { readonly speed: number; readonly maxForce: number };
        readonly spring?: Spring;
      }
    | { readonly kind: 'weld'; readonly spring?: Spring }
    | {
        readonly kind: 'wheel';
        /** Direction of the suspension, as seen from the node. Default straight up. */
        readonly axis?: readonly [x: number, y: number];
        readonly limits?: readonly [min: number, max: number];
        readonly motor?: { readonly speed: number; readonly maxTorque: number };
        readonly spring?: Spring;
      }
    | {
        readonly kind: 'mouse';
        /** Where to pull it, in meters from where the node starts. Default there. */
        readonly target?: readonly [x: number, y: number];
        /** The strongest pull in newtons. Default 100 times the weight of the body. */
        readonly maxForce?: number;
        readonly spring?: Spring;
      }
  );

/** A joint in the running game. */
export interface Joint {
  /** What kind of joint it is. */
  readonly kind: JointDef['kind'];
  /** One node. */
  readonly a: Node2D;
  /** The other node, or null for the world. */
  readonly b: Node2D | null;
  /**
   * False once it is broken or destroyed, also because one of the bodies is gone or went to
   * another scene.
   */
  readonly alive: boolean;
  /**
   * Where it is now: the angle of a hinge, the length of a rod, the way along a line. Angles and
   * ways are 0 at the start.
   */
  readonly value: number;
  /** Newtons that it had to hold in the last step. */
  readonly force: number;
  /** Where it holds `a` and `b` now, in the world, such as to draw a rope between them. */
  readonly ends: readonly [a: Readonly<Vec2>, b: Readonly<Vec2>];
  /** The speed of the motor. Setting it on a joint without a motor throws an error. */
  motorSpeed: number;
  /** The smallest and largest `value`, or null. */
  limits: readonly [min: number, max: number] | null;
  /** The length of a `distance` joint without a load. Other kinds don't use it. */
  length: number;
  /** Moves the target of a `mouse` joint. Other kinds don't use it. */
  setTarget(x: number, y: number): void;
  /** Called when it breaks because of `breakForce`. */
  onBreak(listener: () => void): Unsubscribe;
  /** Takes the joint away. */
  destroy(): void;
}

/** How an explosion pushes bodies. */
export interface ExplosionDef {
  /** The middle, in the world. */
  readonly position: Point;
  /** Bodies this near get the full push. */
  readonly radius: number;
  /** How much farther out the push fades to nothing. Default 0. */
  readonly falloff?: number;
  /** Newton seconds per meter of the side that faces the explosion. Negative pulls. */
  readonly impulse: number;
  /** Categories that are pushed. Default all. */
  readonly collidesWith?: readonly CategoryName[];
}

/** The physics of one scene. */
export interface PhysicsWorld {
  /** m/s². Positive y pulls down. Can be changed while the game runs. */
  readonly gravity: Vec2;
  /** Stops physics and `onFixedUpdate` while the rest of the game goes on. */
  paused: boolean;
  /** How fast bodies have to hit each other for `onHit`, in m/s. Default 1. */
  hitSpeed: number;

  /**
   * The nearest solid shape on the line between two points, or null. Shapes that the line starts in
   * don't count.
   */
  raycast(fromX: number, fromY: number, toX: number, toY: number, filter?: QueryFilter): RayHit | null;
  /** Everything on the line, the nearest first. */
  raycastAll(fromX: number, fromY: number, toX: number, toY: number, filter?: QueryFilter): RayHit[];
  /**
   * Moves a circle, capsule, box or polygon along a line and returns the first hit, or null. What it
   * touches at the start is hit at the distance 0.
   */
  castShape(shape: ShapeGeometry, fromX: number, fromY: number, toX: number, toY: number, filter?: QueryFilter): RayHit | null;
  /**
   * The nodes whose bodies are at a point. The ground of a tilemap is made of chains, which have no
   * inside: ask the tilemap itself which tile is there.
   */
  nodesAt(x: number, y: number, filter?: QueryFilter): Node2D[];
  /** The nodes whose bodies touch a circle. */
  nodesInCircle(x: number, y: number, radius: number, filter?: QueryFilter): Node2D[];
  /** The nodes whose bodies touch a rectangle. `x` and `y` are its center. */
  nodesInBox(x: number, y: number, width: number, height: number, filter?: QueryFilter): Node2D[];

  /** Connects two bodies. The joint ends with either of them. */
  join(def: JointDef): Joint;
  /** Pushes everything near a point away from it. */
  explode(def: ExplosionDef): void;
}


/** The physics of the scene that is running, the same as `Scenes.current.physics`. */
export declare const Physics: PhysicsWorld;
