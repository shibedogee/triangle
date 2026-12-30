import { checkOf, ELEMENT_PARTS, PART_NAMES, type PartDefs, type PartName } from '../parts.ts';
import type { TextDef } from '../text.ts';
import { checkSetting, isUiSetting, isUiType, UI_TYPES, type UiSettings, type UiType } from '../ui/settings.ts';
import {
  arrayOf,
  boolean,
  type Check,
  type Checks,
  fraction,
  isObject,
  number,
  object,
  oneOf,
  optional,
  type OptionalCheck,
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

/**
 * One node of a scene, with the nodes below it. `type` says what it is and what else can be said
 * about it: a node in the world has parts such as `sprite`, and an element of the user interface has
 * settings such as `width`, and of the parts only a timeline.
 */
export interface NodeDef extends Partial<Readonly<Omit<PartDefs, 'text'>>>, Omit<UiSettings, 'text'> {
  readonly name: string;
  /** Default `Node2D`. */
  readonly type?: NodeType;
  /** The words of an element, or the part of a node in the world that shows text. */
  readonly text?: TextDef | string;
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
  /** The draw order: a whole number from -32768 to 32767. Others are rounded, and stop at these limits. */
  readonly z?: number;
  readonly visible?: boolean;
  /** 0 to 1, for the node and all below it. */
  readonly opacity?: number;
  /** Nothing else is drawn between the node and those below it, as for a character made of parts. */
  readonly drawsAsOne?: boolean;
  readonly enabled?: boolean;
  /** Parts that the game leaves out, as if they weren't here. Their settings stay for another time. */
  readonly off?: readonly (PartName | 'script')[];
  readonly runsWhenPaused?: boolean;
  /** Values that say more about the node, for scripts. Anything that JSON can hold. */
  readonly properties?: Readonly<Record<string, unknown>>;
  readonly script?: ScriptDef;
  /** Makes this node from a prefab. What else is given here replaces what the prefab says. */
  readonly prefab?: string;
  readonly children?: readonly NodeDef[];
}

/** What a node is: something in the world, or an element of the user interface. */
export type NodeType = 'Node2D' | UiType;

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

type OwnKeys = Omit<NodeDef, keyof PartDefs | keyof UiSettings>;

const ownChecks: Checks<OwnKeys> = {
  name: checkName,
  type: optional(oneOf('Node2D', ...UI_TYPES)),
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
  // Asked for when it is needed, because the parts and this file need each other.
  off: optional((value, at) => { arrayOf(oneOf(...PART_NAMES, 'script'))(value, at); }),
  runsWhenPaused: optional(boolean),
  properties: optional(record(() => {})),
  script: optional(object<ScriptDef>({ file: text, props: optional(record(() => {})) })),
  prefab: optional(text),
  children: optional((value, at) => {
    checkNodes(value, at);
  }),
};

/** What is only for nodes in the world. */
const IN_WORLD = ['position', 'layer', 'drawsAsOne'] as const;

/** Checks everything but the settings of elements. */
function nodeCheck(own: Readonly<Record<string, Check | OptionalCheck>>, parts: () => readonly (keyof PartDefs)[]): Check {
  // Asked for when it is needed, because the parts and this file need each other.
  let check: Check | null = null;
  return (value, at) => {
    const partChecks = Object.fromEntries(parts().map((name) => [name, optional(checkOf(name))]));
    check ??= object({ ...own, ...partChecks } as Checks<Record<string, unknown>>);
    check(value, at);
  };
}

const checkInWorld = nodeCheck(ownChecks, () => PART_NAMES);
const checkOnScreen = nodeCheck(
  Object.fromEntries(Object.entries(ownChecks).filter(([key]) => !(IN_WORLD as readonly string[]).includes(key))),
  () => ELEMENT_PARTS,
);

/** An element of the user interface: its settings, and what all nodes have. */
function checkElement(def: Readonly<Record<string, unknown>>, type: UiType, at: Place): void {
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(def)) {
    if (isUiSetting(key)) {
      if (value !== undefined) checkSetting(type, key, value, at);
    } else if ([...IN_WORLD, ...PART_NAMES].includes(key as 'layer') && !ELEMENT_PARTS.includes(key as 'timeline')) {
      at.key(key).fail(`is for nodes in the world, and a ${type} is on the screen. Give it a node of its own`);
    } else {
      rest[key] = value;
    }
  }
  checkOnScreen(rest, at);
}

/**
 * What is said about a node of a prefab can be a part of a sprite, and doesn't have to say what the
 * node is. All of it is checked once both are put together.
 */
function checkChange(value: unknown, at: Place): void {
  if (!isObject(value)) return at.fail('must be an object');
  const { script, children, ...rest } = value;
  const own: Record<string, unknown> = {};
  for (const [key, each] of Object.entries(rest)) {
    if (PART_NAMES.includes(key as 'sprite')) {
      if (!isObject(each) && !(key === 'text' && typeof each === 'string')) at.key(key).fail('must be an object');
    } else if (!isUiSetting(key)) {
      own[key] = each;
    }
  }
  checkInWorld(own, at);
  if (script !== undefined && !isObject(script)) at.key('script').fail('must be an object');
  if (children === undefined) return;
  arrayOf((child, place) => (isObject(child) && child.prefab === undefined ? checkChange : checkNode)(child, place))(children, at.key('children'));
}

export function checkNode(value: unknown, at: Place): void {
  if (!isObject(value)) return at.fail('must be an object');
  const def = value as unknown as NodeDef;
  if ('ui' in value) {
    at.key('ui').fail('is from an older version. Open the project in the editor, which makes elements nodes of their own');
  }
  if (def.prefab !== undefined) return checkChange(value, at);
  if (isUiType(def.type)) {
    checkElement(value, def.type, at);
    return;
  }
  const setting = Object.keys(value).find((key) => key !== 'text' && isUiSetting(key));
  if (setting !== undefined) {
    at.key(setting).fail(`is only for elements of the user interface, whose "type" is one of: ${UI_TYPES.join(', ')}`);
  }
  checkInWorld(def, at);
  const { body, scale, skew } = def;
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
