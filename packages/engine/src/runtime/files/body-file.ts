import type { BodyDef as PlainBodyDef, Limits, ShapeDef, ShapeGeometry, Spring } from '../../physics/types.ts';
import {
  arrayOf,
  boolean,
  byKind,
  type Check,
  type Checks,
  notNegative,
  number,
  object,
  oneOf,
  optional,
  pair,
  positive,
  text,
} from './check.ts';

type Pair = readonly [x: number, y: number];

interface JointBase {
  /** The name of the other node with a body, looked for from this one on. Without it, the world holds the node. */
  readonly b?: string;
  /** Where the joint holds this node, in meters from it. Default its center. */
  readonly anchorA?: Pair;
  /**
   * Where the joint holds `b`, in meters from it. Default the same place in the world as `anchorA`, and for a
   * `distance` joint the center of `b`. Without `b` it is a place in the world, in meters from where this
   * node starts, which a `distance` joint has to give.
   */
  readonly anchorB?: Pair;
  /** Whether the two bodies collide with each other. Default false. */
  readonly collide?: boolean;
  /** The joint breaks when it has to hold more than this many newtons. Default never. */
  readonly breakForce?: number;
}

/** A joint in a scene: what `Physics.join` takes, with names for nodes. `a` is the node that it is written at. */
export type BodyJointDef = JointBase &
  (
    | {
        readonly kind: 'revolute';
        readonly limits?: Limits;
        readonly motor?: { readonly speed: number; readonly maxTorque: number };
        readonly spring?: Spring;
      }
    | { readonly kind: 'distance'; readonly length?: number; readonly limits?: Limits; readonly spring?: Spring }
    | {
        readonly kind: 'prismatic';
        /** Direction of the line, as seen from the node. */
        readonly axis: Pair;
        readonly limits?: Limits;
        readonly motor?: { readonly speed: number; readonly maxForce: number };
        readonly spring?: Spring;
      }
    | { readonly kind: 'weld'; readonly spring?: Spring }
    | {
        readonly kind: 'wheel';
        /** Direction of the suspension, as seen from the node. Default straight up. */
        readonly axis?: Pair;
        readonly limits?: Limits;
        readonly motor?: { readonly speed: number; readonly maxTorque: number };
        readonly spring?: Spring;
      }
    | {
        readonly kind: 'mouse';
        /** Where to pull it, in meters from where the node starts. Default there. */
        readonly target?: Pair;
        /** The strongest pull in newtons. Default 100 times the weight of the body. */
        readonly maxForce?: number;
        readonly spring?: Spring;
      }
  );

/** What the body of a node is made from, with the joints that hold it. */
export interface BodyDef extends PlainBodyDef {
  readonly joints?: readonly BodyJointDef[];
}

type JointKind = BodyJointDef['kind'];
type JointOfKind<K extends JointKind> = Extract<BodyJointDef, { kind: K }>;
type ShapeKind = ShapeGeometry['kind'];
type ShapeOfKind<K extends ShapeKind> = Extract<ShapeDef, { kind: K }>;
type CommonShape = Omit<ShapeOfKind<'circle'>, 'kind' | 'radius'>;

const commonShape: Checks<CommonShape> = {
  offset: optional(pair(number)),
  angle: optional(number),
  density: optional(notNegative),
  friction: optional(notNegative),
  bounce: optional(notNegative),
  rollingResistance: optional(notNegative),
  surfaceSpeed: optional(number),
  trigger: optional(boolean),
  oneWay: optional(boolean),
  category: optional(text),
  collidesWith: optional(arrayOf(text)),
};

const capsule = object<ShapeOfKind<'capsule'>>({
  kind: text,
  radius: positive,
  height: positive,
  ...commonShape,
});

const shapes: Record<ShapeKind, Check> = {
  box: object<ShapeOfKind<'box'>>({
    kind: text,
    width: positive,
    height: positive,
    ...commonShape,
  }),
  circle: object<ShapeOfKind<'circle'>>({ kind: text, radius: positive, ...commonShape }),
  capsule: (value, at) => {
    capsule(value, at);
    const { radius, height } = value as ShapeOfKind<'capsule'>;
    if (height < 2 * radius) {
      at.key('height').fail('must be at least twice the radius: it includes the round ends');
    }
  },
  polygon: object<ShapeOfKind<'polygon'>>({
    kind: text,
    points: arrayOf(pair(number), 3),
    ...commonShape,
  }),
  chain: object<ShapeOfKind<'chain'>>({
    kind: text,
    points: arrayOf(pair(number), 2),
    loop: optional(boolean),
    ...commonShape,
  }),
};

const commonJoint: Checks<JointBase & { kind: string }> = {
  kind: text,
  b: optional(text),
  anchorA: optional(pair(number)),
  anchorB: optional(pair(number)),
  collide: optional(boolean),
  breakForce: optional(notNegative),
};
const spring = optional(object<Spring>({ hertz: notNegative, damping: optional(notNegative) }));
const limits = optional((value, at) => {
  pair(number)(value, at);
  const [min, max] = value as Limits;
  if (min > max) at.fail(`must go from the smaller to the larger number, but they are ${min} and ${max}`);
});
const turning = optional(object<{ speed: number; maxTorque: number }>({ speed: number, maxTorque: notNegative }));
const direction: Check = (value, at) => {
  pair(number)(value, at);
  const [x, y] = value as Pair;
  if (x === 0 && y === 0) at.fail('must have a direction, but is [0, 0]');
};

const joints: Record<JointKind, Check> = {
  revolute: object<JointOfKind<'revolute'>>({ ...commonJoint, limits, motor: turning, spring }),
  distance: (value, at) => {
    object<JointOfKind<'distance'>>({ ...commonJoint, length: optional(notNegative), limits, spring })(value, at);
    const { b, anchorB } = value as JointOfKind<'distance'>;
    if (b === undefined && anchorB === undefined) at.fail('needs "b", the name of the other node, or "anchorB", the place in the world that it holds on to');
  },
  prismatic: object<JointOfKind<'prismatic'>>({
    ...commonJoint,
    axis: direction,
    limits,
    motor: optional(object<{ speed: number; maxForce: number }>({ speed: number, maxForce: notNegative })),
    spring,
  }),
  weld: object<JointOfKind<'weld'>>({ ...commonJoint, spring }),
  wheel: object<JointOfKind<'wheel'>>({ ...commonJoint, axis: optional(direction), limits, motor: turning, spring }),
  mouse: (value, at) => {
    object<JointOfKind<'mouse'>>({ ...commonJoint, target: optional(pair(number)), maxForce: optional(notNegative), spring })(value, at);
    if ((value as JointOfKind<'mouse'>).b !== undefined) at.key('b').fail('must be left out: a mouse joint pulls the node to a place in the world');
  },
};

const checkFields = object<BodyDef>({
  type: optional(oneOf('static', 'kinematic', 'dynamic')),
  shapes: arrayOf(byKind(shapes)),
  fixedRotation: optional(boolean),
  bullet: optional(boolean),
  gravityScale: optional(number),
  linearDamping: optional(notNegative),
  angularDamping: optional(notNegative),
  canSleep: optional(boolean),
  joints: optional(arrayOf(byKind(joints))),
});

export const checkBody: Check = (value, at) => {
  checkFields(value, at);
  const { type = 'dynamic', shapes } = value as BodyDef;
  // The solid tiles of a node are added to its body.
  if (type === 'dynamic' && shapes.length === 0) at.key('shapes').fail('must have at least 1 item');
};
