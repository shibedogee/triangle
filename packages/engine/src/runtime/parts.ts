/** The parts that a node can have, such as a sprite or a body, and how each is made from its description. */
import type { Rect } from '../math.ts';
import type { Body } from '../physics/types.ts';
import { Agent, type AgentDef, checkAgent, makeAgent } from './agent.ts';
import type { Affine } from './affine.ts';
import { AudioEmitter, type AudioEmitterDef, checkEmitter, makeEmitter } from './audio-emitter.ts';
import { Animator, type AnimatorDef, checkAnimator, makeAnimator, soundsOf } from './animator.ts';
import type { PictureSize } from './aspect.ts';
import type { Assets } from './assets.ts';
import { Camera, type CameraDef, checkCamera, makeCamera } from './camera.ts';
import type { DrawList } from './draw-list.ts';
import { checkDrawing, Drawing, type DrawingDef, makeDrawing } from './drawing.ts';
import type { Check, Place } from './files/check.ts';
import type { Project } from './files/project-file.ts';
import type { NodeDef } from './files/scene-file.ts';
import type { LayerState } from './graphics.ts';
import { checkLight, checkOccluder, Light, type LightDef, makeLight, makeOccluder, Occluder, type OccluderDef } from './lighting.ts';
import { checkMover, makeMover, Mover, type MoverDef } from './mover.ts';
import { checkNavMesh, makeNavMesh, type NavMesh, type NavMeshDef } from './nav-mesh.ts';
import type { Node2D, SceneNode } from './node.ts';
import type { NodeState } from './node-state.ts';
import { checkParallax, makeParallax, Parallax, type ParallaxDef } from './parallax.ts';
import { checkParticles, makeParticles, Particles, type ParticlesDef } from './particles.ts';
import { checkFollower, checkPath, Follower, type FollowerDef, makeFollower, makePath, Path, type PathDef } from './path.ts';
import { checkPointerArea, makePointerArea, PointerArea, type PointerAreaDef } from './pointer-area.ts';
import { checkSprite, makeSprite, Sprite, type SpriteDef } from './sprite.ts';
import { checkText, makeText, Text, type TextDef } from './text.ts';
import { checkTimeline, makeTimeline, Timeline, type TimelineDef } from './timeline.ts';
import { checkTilemap, makeTilemap, Tilemap, type TilemapDef } from './tilemap.ts';
import { checkTrail, makeTrail, Trail, type TrailDef } from './trail.ts';
import { type BodyDef, checkBody } from './files/body-file.ts';
import { isUiType } from './ui/settings.ts';

/** What the parts of a node's description can refer to. */
export interface NodeContext {
  readonly assets: Assets;
  readonly project: Pick<Project, 'layers' | 'world' | 'text' | 'rendering'>;
  /** How large the picture is now. */
  readonly picture: PictureSize;
  readonly layers: ReadonlyMap<string, LayerState>;
}

/** The parts by name. A node has at most one of each. */
export interface Parts {
  sprite: Sprite;
  text: Text;
  drawing: Drawing;
  animator: Animator;
  timeline: Timeline;
  body: Body<Node2D>;
  mover: Mover;
  camera: Camera;
  audio: AudioEmitter;
  particles: Particles;
  trail: Trail;
  tilemap: Tilemap;
  parallax: Parallax;
  light: Light;
  occluder: Occluder;
  path: Path;
  follower: Follower;
  pointer: PointerArea;
  navmesh: NavMesh;
  agent: Agent;
}

/** What each part is made from. */
export interface PartDefs {
  sprite: SpriteDef;
  text: TextDef;
  drawing: DrawingDef;
  animator: AnimatorDef;
  timeline: TimelineDef;
  body: BodyDef;
  mover: MoverDef;
  camera: CameraDef;
  audio: AudioEmitterDef;
  particles: ParticlesDef;
  trail: TrailDef;
  tilemap: TilemapDef;
  parallax: ParallaxDef;
  light: LightDef;
  occluder: OccluderDef;
  path: PathDef;
  follower: FollowerDef;
  pointer: PointerAreaDef;
  navmesh: NavMeshDef;
  agent: AgentDef;
}

export type PartName = keyof Parts;

/** What the engine calls on a part that has it. */
export interface PartHooks {
  /** All nodes that came with this one are in the scene. `find` looks for the nearest one with a name. */
  link?(find: (name: string) => SceneNode | null): void;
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

/** A font can also be one that the browser knows, which has no file. */
export const fontFile = (font: string | undefined): string | undefined =>
  font !== undefined && /\.(ttf|otf|woff2?|fnt)$/i.test(font) ? font : undefined;

const list = (value: string | readonly string[] | undefined): readonly string[] =>
  value === undefined ? [] : typeof value === 'string' ? [value] : value;

/**
 * The order is the one in which parts of the same node are drawn. It is a function because these
 * files need each other, and whichever is loaded first has to find the others ready.
 */
const createKinds = (): Kinds => ({
  parallax: { check: checkParallax, make: makeParallax },
  tilemap: {
    check: checkTilemap,
    files: ({ map, tileset }) => [[map, 'map'], [tileset, 'tileset']],
    make: makeTilemap,
  },
  trail: { check: checkTrail, files: ({ texture }) => [[texture, 'texture']], make: makeTrail },
  sprite: {
    check: checkSprite,
    files: ({ texture, normalMap }) => [[texture, 'texture'], [normalMap, 'normalMap']],
    make: makeSprite,
  },
  drawing: { check: checkDrawing, make: makeDrawing },
  particles: {
    check: checkParticles,
    files: ({ texture }) => list(texture).map((path) => [path, 'texture'] as const),
    make: makeParticles,
  },
  text: { check: checkText, files: ({ font }) => [[fontFile(font), 'font']], make: makeText },
  animator: {
    check: checkAnimator,
    files: ({ source, animations }) => [
      [source, 'source'],
      ...[...soundsOf(animations)].map(([sound, name]) => [sound, `animations.${name}`] as const),
    ],
    make: makeAnimator,
  },
  timeline: {
    check: checkTimeline,
    files: ({ animations }) => [...soundsOf(animations)].map(([sound, name]) => [sound, `animations.${name}`] as const),
    make: makeTimeline,
  },
  path: { check: checkPath, make: makePath },
  follower: { check: checkFollower, make: makeFollower },
  navmesh: { check: checkNavMesh, make: makeNavMesh },
  agent: { check: checkAgent, make: makeAgent },
  mover: { check: checkMover, make: makeMover },
  camera: { check: checkCamera, make: makeCamera },
  audio: { check: checkEmitter, files: ({ clip }) => [[clip, 'clip']], make: makeEmitter },
  light: { check: checkLight, make: makeLight },
  occluder: { check: checkOccluder, make: makeOccluder },
  pointer: { check: checkPointerArea, make: makePointerArea },
});

let made: Kinds | null = null;
const kinds = (): Kinds => (made ??= createKinds());

const NAMES = [
  'parallax',
  'tilemap',
  'trail',
  'sprite',
  'drawing',
  'particles',
  'text',
  'animator',
  // Before what it can change, such as the progress of a follower.
  'timeline',
  'path',
  'follower',
  'navmesh',
  // Before the mover, which it moves.
  'agent',
  'mover',
  'camera',
  'audio',
  'light',
  'occluder',
  'pointer',
] as const satisfies readonly (keyof Kinds)[];

export const PART_NAMES: readonly PartName[] = ['body', ...NAMES];
/** What an element of the user interface can have. */
export const ELEMENT_PARTS: readonly PartName[] = ['timeline'];

export function checkOf(name: PartName): Check {
  return name === 'body' ? checkBody : kinds()[name].check;
}

/** If a part, or the script, is turned off. */
export const isOff = ({ off }: NodeDef, name: PartName | 'script'): boolean => off?.includes(name) ?? false;

/** The parts that a description has and doesn't turn off. An element's `text` are its words, and no part. */
export const partsIn = (def: NodeDef): readonly PartName[] =>
  (isUiType(def.type) ? ELEMENT_PARTS : PART_NAMES).filter((name) => def[name] !== undefined && !isOff(def, name));

/** Calls `add` for each file that a node names, without its script and those below it. */
export function filesOf(def: NodeDef, add: (path: string, key: string) => void): void {
  // A node from a prefab may not say what it is.
  for (const key of ['font', 'background', 'texture'] as const) {
    const path = key === 'font' ? fontFile(def.font) : def[key];
    if (path && !path.startsWith('#')) add(path, key);
  }
  for (const name of partsIn(def)) {
    const part = def[name];
    if (name === 'body' || typeof part !== 'object') continue;
    const { files } = kinds()[name] as PartKind<unknown, unknown>;
    for (const [path, key] of files?.(part) ?? []) {
      if (path !== undefined) add(path, `${name}.${key}`);
    }
  }
}

/** Makes all parts that the description has, apart from the body, which needs the physics world. */
export function makeParts(def: NodeDef, state: NodeState, at: Place, context: NodeContext): void {
  for (const name of partsIn(def)) if (name !== 'body') makePart(name, def[name], state, at, context);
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
  const parts = [...NAMES.map((each) => state[each]), state.ui].filter((each) => each !== null) as unknown as readonly (PartHooks & Partial<Visual>)[];
  state.visuals = parts.filter((each): each is typeof each & Visual => each.draw !== undefined);
  state.hooks = parts.filter(({ enter, step, tick, leave }) => enter ?? step ?? tick ?? leave);
}
