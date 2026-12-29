import type { BodyDef, ShapeDef, ShapeGeometry } from '../../physics/types.ts';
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
    points: arrayOf(pair(number), 3, 8),
    ...commonShape,
  }),
  chain: object<ShapeOfKind<'chain'>>({
    kind: text,
    points: arrayOf(pair(number), 4),
    loop: optional(boolean),
    ...commonShape,
  }),
};

export const checkBody = object<BodyDef>({
  type: optional(oneOf('static', 'kinematic', 'dynamic')),
  shapes: arrayOf(byKind(shapes), 1),
  fixedRotation: optional(boolean),
  bullet: optional(boolean),
  gravityScale: optional(number),
  linearDamping: optional(notNegative),
  angularDamping: optional(notNegative),
  canSleep: optional(boolean),
});
