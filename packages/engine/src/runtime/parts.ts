/** The parts that a node can have, such as a sprite or a body, and how each is made from its description. */
import type { Rect } from '../math.ts';
import type { Body, BodyDef } from '../physics/types.ts';
import type { Affine } from './affine.ts';
import type { Assets } from './assets.ts';
import { Camera, type CameraDef, checkCamera, makeCamera } from './camera.ts';
import type { DrawList } from './draw-list.ts';
import { checkDrawing, Drawing, type DrawingDef, makeDrawing } from './drawing.ts';
import type { Check, Place } from './files/check.ts';
import type { Project } from './files/project-file.ts';
import type { NodeDef } from './files/scene-file.ts';
import type { LayerState } from './graphics.ts';
import type { Node2D } from './node.ts';
import type { NodeState } from './node-state.ts';
import { checkParallax, makeParallax, Parallax, type ParallaxDef } from './parallax.ts';
import { checkSprite, makeSprite, Sprite, type SpriteDef } from './sprite.ts';
import { checkBody } from './files/body-file.ts';

/** What the parts of a node's description can refer to. */
export interface NodeContext {
  readonly assets: Assets;
  readonly project: Pick<Project, 'layers' | 'world' | 'display' | 'text'>;
  readonly layers: ReadonlyMap<string, LayerState>;
}

/** The parts by name. A node has at most one of each. */
export interface Parts {
  sprite: Sprite;
  drawing: Drawing;
  body: Body<Node2D>;
  camera: Camera;
  parallax: Parallax;
}

/** What each part is made from. */
export interface PartDefs {
  sprite: SpriteDef;
  drawing: DrawingDef;
  body: BodyDef;
  camera: CameraDef;
  parallax: ParallaxDef;
}

export type PartName = keyof Parts;

/** What the engine calls on a part that has it. */
export interface PartHooks {
  /** The node is in a scene and has its body. `onReady` comes next. */
  enter?(): void;
  /** Before each physics step, after `onFixedUpdate`. */
  step?(dt: number): void;
  /** Before each picture, after `onUpdate`. */
  tick?(dt: number): void;
  /** The node leaves the scene, or the part is taken away. */
  leave?(): void;
}

/** A part that can be seen. */
export interface Visual {
  /** Around it, in meters from the node. Null if there is nothing to see. */
  readonly bounds: Rect | null;
  /** Adds what it shows. `at` is where the node is drawn. */
  draw(list: DrawList, at: Readonly<Affine>, z: number, state: NodeState): void;
}

interface PartKind<Def, Part> {
  readonly check: Check;
  /** The files that a description names. `key` is where. */
  readonly files?: (def: Def) => Iterable<readonly [path: string | undefined, key: string]>;
  readonly make: (def: Def, owner: NodeState, at: Place, context: NodeContext) => Part;
}

type Kinds = { readonly [K in Exclude<PartName, 'body'>]: PartKind<PartDefs[K], Parts[K]> };

/**
 * The order is the one in which parts of the same node are drawn. It is a function because these
 * files need each other, and whichever is loaded first has to find the others ready.
 */
const createKinds = (): Kinds => ({
  parallax: { check: checkParallax, make: makeParallax },
  sprite: {
    check: checkSprite,
    files: ({ texture, normalMap }) => [[texture, 'texture'], [normalMap, 'normalMap']],
    make: makeSprite,
  },
  drawing: { check: checkDrawing, make: makeDrawing },
  camera: { check: checkCamera, make: makeCamera },
});

let made: Kinds | null = null;
const kinds = (): Kinds => (made ??= createKinds());

const NAMES = [
  'parallax',
  'sprite',
  'drawing',
  'camera',
] as const satisfies readonly (keyof Kinds)[];

export const PART_NAMES: readonly PartName[] = ['body', ...NAMES];

export function checkOf(name: PartName): Check {
  return name === 'body' ? checkBody : kinds()[name].check;
}

/** Calls `add` for each file that the parts of a node name. */
export function filesOf(def: NodeDef, add: (path: string, key: string) => void): void {
  for (const name of NAMES) {
    const part = def[name];
    if (part === undefined) continue;
    const { files } = kinds()[name] as PartKind<unknown, unknown>;
    for (const [path, key] of files?.(part) ?? []) {
      if (path !== undefined) add(path, `${name}.${key}`);
    }
  }
}

/** Makes all parts that the description has, apart from the body, which needs the physics world. */
export function makeParts(def: NodeDef, state: NodeState, at: Place, context: NodeContext): void {
  for (const name of NAMES) if (def[name] !== undefined) makePart(name, def[name], state, at, context);
}

export function makePart(
  name: Exclude<PartName, 'body'>,
  def: unknown,
  state: NodeState,
  at: Place,
  context: NodeContext,
): void {
  const kind = kinds()[name] as PartKind<unknown, unknown>;
  const place = at.key(name);
  kind.check(def, place);
  let part: unknown;
  try {
    part = kind.make(def, state, place, context);
  } catch (error) {
    if (error instanceof Error && error.name === 'FileError') throw error;
    place.fail(`can't be used: ${error instanceof Error ? error.message : String(error)}`, error);
  }
  setPart(state, name, part as Parts[typeof name]);
}

/** Puts a part in its place, or takes it away. */
export function setPart(state: NodeState, name: Exclude<PartName, 'body'>, part: object | null): void {
  (state as unknown as Record<string, unknown>)[name] = part;
  const parts = NAMES.flatMap((each) => state[each] ?? []) as readonly (PartHooks & Partial<Visual>)[];
  state.visuals = parts.filter((each): each is typeof each & Visual => each.draw !== undefined);
  state.hooks = parts.filter(({ enter, step, tick, leave }) => enter ?? step ?? tick ?? leave);
}
