import { PART_NAMES, checkOf, type PartDefs } from '../parts.ts';
import {
  arrayOf,
  boolean,
  type Check,
  type Checks,
  fraction,
  number,
  object,
  oneOf,
  optional,
  pair,
  Place,
  record,
  text,
} from './check.ts';

export interface ScriptDef {
  /** Path of the script. */
  readonly file: string;
  /** Values for the fields that the script exposes. */
  readonly props?: Readonly<Record<string, unknown>>;
}

/** One node of a scene, with the nodes below it. */
export interface NodeDef extends Partial<Readonly<PartDefs>> {
  readonly name: string;
  readonly tags?: readonly string[];
  /** Meters from the parent. */
  readonly position?: readonly [x: number, y: number];
  /** Radians, clockwise on screen. */
  readonly rotation?: number;
  /** Must be left out on a node with a body, because shapes are not scaled. */
  readonly scale?: readonly [x: number, y: number];
  /** Radians that it leans over. Must be left out on a node with a body too. */
  readonly skew?: number;
  /** A layer of the project. The node's z starts at that of the layer, not of the parent. */
  readonly layer?: string;
  readonly z?: number;
  readonly visible?: boolean;
  /** 0 to 1, for the node and all below it. */
  readonly opacity?: number;
  /** Nothing else is drawn between the node and those below it, as for a character made of parts. */
  readonly drawsAsOne?: boolean;
  readonly enabled?: boolean;
  readonly runsWhenPaused?: boolean;
  /** Values that say more about the node, for scripts. Anything that JSON can hold. */
  readonly properties?: Readonly<Record<string, unknown>>;
  readonly script?: ScriptDef;
  /** Makes this node from a prefab. What else is given here replaces what the prefab says. */
  readonly prefab?: string;
  readonly children?: readonly NodeDef[];
}

/** What a `.scene` file holds, as JSON. */
export interface SceneFile {
  readonly format: 1;
  readonly name: string;
  readonly nodes: readonly NodeDef[];
  /** The light of the scene. Without it, everything has its full brightness. */
  readonly lighting?: { readonly ambient: string };
}

const checkName: Check = (value, at) => {
  text(value, at);
  if ((value as string).includes('/')) at.fail('must not contain "/", which separates names');
};

type OwnKeys = Omit<NodeDef, keyof PartDefs>;

const ownChecks: Checks<OwnKeys> = {
  name: checkName,
  tags: optional(arrayOf(text)),
  position: optional(pair(number)),
  rotation: optional(number),
  scale: optional(pair(number)),
  skew: optional(number),
  layer: optional(text),
  z: optional(number),
  visible: optional(boolean),
  opacity: optional(fraction),
  drawsAsOne: optional(boolean),
  enabled: optional(boolean),
  runsWhenPaused: optional(boolean),
  properties: optional(record(() => {})),
  script: optional(object<ScriptDef>({ file: text, props: optional(record(() => {})) })),
  prefab: optional(text),
  children: optional((value, at) => {
    checkNodes(value, at);
  }),
};

/** `partCheck` is for each part. */
function nodeCheck(partCheck: (name: keyof PartDefs) => Check): Check {
  // Asked for when it is needed, because the parts and this file need each other.
  let check: Check | null = null;
  return (value, at) => {
    check ??= object<NodeDef>({
      ...ownChecks,
      ...(Object.fromEntries(
        PART_NAMES.map((name) => [name, optional(partCheck(name))]),
      ) as unknown as Checks<Partial<PartDefs>>),
    } as Checks<NodeDef>);
    check(value, at);
  };
}

const checkKeys = nodeCheck(checkOf);

/** What a node made from a prefab says can be a part of a sprite. It is checked once put together. */
const checkChanges = nodeCheck(() => (value, at) => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) at.fail('must be an object');
});

export function checkNode(value: unknown, at: Place): void {
  const isChange = typeof value === 'object' && value !== null && 'prefab' in value;
  if (isChange) {
    const { script, children, ...rest } = value as NodeDef;
    checkChanges(rest, at);
    children?.forEach((child, index) => {
      checkChanges({ ...child, script: undefined }, at.key('children').index(index));
    });
    if (script !== undefined && typeof script !== 'object') at.key('script').fail('must be an object');
    return;
  }
  checkKeys(value, at);
  const { body, scale, skew } = value as NodeDef;
  if (body !== undefined && scale !== undefined && (scale[0] !== 1 || scale[1] !== 1)) {
    at.key('scale').fail(
      'must be [1, 1] or left out on a node with a body, because shapes are not scaled. ' +
        'Scale a node below it, or set the size of the sprite and the shapes',
    );
  }
  if (body !== undefined && skew !== undefined && skew !== 0) {
    at.key('skew').fail('must be 0 or left out on a node with a body, because shapes are not skewed. Skew a node below it');
  }
}

const checkNodes = arrayOf(checkNode);

const checkSceneKeys = object<SceneFile>({
  format: oneOf(1),
  name: text,
  nodes: checkNodes,
  lighting: optional(object<NonNullable<SceneFile['lighting']>>({ ambient: text })),
});

export function readScene(json: unknown, file: string): SceneFile {
  checkSceneKeys(json, new Place(file));
  return json as SceneFile;
}

export function readNode(json: unknown, at: Place): NodeDef {
  checkNode(json, at);
  return json as NodeDef;
}
