import type { BodyDef, ShapeDef } from '../../physics/types.ts';
import type { Frame } from '../../render/types.ts';
import type { Rect } from '../camera.ts';
import {
  arrayOf,
  boolean,
  byKind,
  type Check,
  type Checks,
  color,
  fraction,
  notNegative,
  number,
  object,
  oneOf,
  optional,
  pair,
  Place,
  positive,
  record,
  text,
} from './check.ts';

export interface SpriteDef {
  /** Path of the image. */
  readonly texture: string;
  /** The part of the image to show, in pixels. Default all of it. */
  readonly frame?: Frame;
  /** Width and height in meters. By default the size in pixels / `pixelsPerMeter`. */
  readonly size?: readonly [number, number];
  /** The point of the image that sits at the node, 0 to 1. Default [0.5, 0.5]. */
  readonly anchor?: readonly [number, number];
  readonly flipX?: boolean;
  readonly flipY?: boolean;
  /** `#RRGGBB`. Default white, which leaves the image as it is. */
  readonly tint?: string;
  /** 0 to 1. */
  readonly alpha?: number;
}

export interface CameraDef {
  /** Default 1. */
  readonly zoom?: number;
  /** Name or path of the node to keep in the center. A path starts at the top of the scene. */
  readonly follow?: string;
  /** Seconds. Default 0: no delay. */
  readonly smoothing?: number;
  /** The part of the world that the picture stays inside, in meters. */
  readonly limits?: Rect;
}

export interface ScriptDef {
  /** Path of the script. */
  readonly file: string;
  /** Values for the fields that the script marks with `@expose`. */
  readonly props?: Readonly<Record<string, unknown>>;
}

/** One node of a scene, with the nodes below it. */
export interface NodeDef {
  readonly name: string;
  readonly tags?: readonly string[];
  /** Meters from the parent. */
  readonly position?: readonly [number, number];
  /** Radians, clockwise on screen. */
  readonly rotation?: number;
  /** Must be left out on a node with a body, because shapes are not scaled. */
  readonly scale?: readonly [number, number];
  /** A layer of the project. The node's z starts at that of the layer, not of the parent. */
  readonly layer?: string;
  readonly z?: number;
  readonly visible?: boolean;
  readonly sprite?: SpriteDef;
  readonly body?: BodyDef;
  readonly camera?: CameraDef;
  readonly script?: ScriptDef;
  readonly children?: readonly NodeDef[];
}

/** What a `.scene` file holds, as JSON. */
export interface SceneFile {
  readonly format: 1;
  readonly name: string;
  readonly nodes: readonly NodeDef[];
}

type ShapeKind = ShapeDef['kind'];
type ShapeOfKind<K extends ShapeKind> = Extract<ShapeDef, { kind: K }>;
type CommonShape = Omit<ShapeOfKind<'circle'>, 'kind' | 'radius'>;

const commonShape: Checks<CommonShape> = {
  offset: optional(pair(number)),
  angle: optional(number),
  density: optional(notNegative),
  friction: optional(notNegative),
  bounce: optional(notNegative),
  trigger: optional(boolean),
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

const checkNodeKeys = object<NodeDef>({
  name: (value, at) => {
    text(value, at);
    if ((value as string).includes('/')) at.fail('must not contain "/", which separates names');
  },
  tags: optional(arrayOf(text)),
  position: optional(pair(number)),
  rotation: optional(number),
  scale: optional(pair(number)),
  layer: optional(text),
  z: optional(number),
  visible: optional(boolean),
  sprite: optional(
    object<SpriteDef>({
      texture: text,
      frame: optional(
        object<Frame>({
          x: notNegative,
          y: notNegative,
          width: positive,
          height: positive,
        }),
      ),
      size: optional(pair(positive)),
      anchor: optional(pair(fraction)),
      flipX: optional(boolean),
      flipY: optional(boolean),
      tint: optional(color),
      alpha: optional(fraction),
    }),
  ),
  body: optional(
    object<BodyDef>({
      type: optional(oneOf('static', 'kinematic', 'dynamic')),
      shapes: arrayOf(byKind(shapes), 1),
      fixedRotation: optional(boolean),
      bullet: optional(boolean),
      gravityScale: optional(number),
      linearDamping: optional(notNegative),
      angularDamping: optional(notNegative),
      canSleep: optional(boolean),
    }),
  ),
  camera: optional(
    object<CameraDef>({
      zoom: optional(positive),
      follow: optional(text),
      smoothing: optional(notNegative),
      limits: optional(object<Rect>({ x: number, y: number, width: positive, height: positive })),
    }),
  ),
  script: optional(object<ScriptDef>({ file: text, props: optional(record(() => {})) })),
  children: optional((value, at) => {
    checkNodes(value, at);
  }),
});

function checkNode(value: unknown, at: Place): void {
  checkNodeKeys(value, at);
  const { body, scale } = value as NodeDef;
  if (body !== undefined && scale !== undefined && (scale[0] !== 1 || scale[1] !== 1)) {
    at.key('scale').fail(
      'must be [1, 1] or left out on a node with a body, because shapes are not scaled. ' +
        'Scale a node below it, or set the size of the sprite and the shapes',
    );
  }
}

const checkNodes = arrayOf(checkNode);

const checkSceneKeys = object<SceneFile>({ format: oneOf(1), name: text, nodes: checkNodes });

export function readScene(json: unknown, file: string): SceneFile {
  checkSceneKeys(json, new Place(file));
  return json as SceneFile;
}

export function readNode(json: unknown, at: Place): NodeDef {
  checkNode(json, at);
  return json as NodeDef;
}
