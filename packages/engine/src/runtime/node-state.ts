import type { Body } from '../physics/types.ts';
import { type Affine, createAffine, type Placement } from './affine.ts';
import { type BodyDef, checkBody } from './files/body-file.ts';
import type { Place } from './files/check.ts';
import type { EffectList } from './effects.ts';
import type { LayerState } from './graphics.ts';
import type { Node2D, SceneNode } from './node.ts';
import type { NodePool } from './node-pool.ts';
import type { PartHooks, Parts, Visual } from './parts.ts';
import type { SceneTree } from './scene-tree.ts';
import type { ElementState } from './ui/element.ts';

/** The last pose taken from or given to a node's body, and the parent it was worked out for. */
export interface SeenPose extends Placement {
  readonly parent: Affine;
}

type PartFields = { [K in keyof Parts]: Parts[K] | null };

/**
 * What the engine keeps for a node. It is apart from `SceneNode` so that the class that scripts
 * extend shows only what scripts may use, and a script's own fields can't clash with it.
 */
export class NodeState implements Placement, PartFields {
  /** Another one after the script was changed while the game plays. */
  node: SceneNode;
  /** Counts how often that happened. */
  version = 0;
  name: string;
  readonly tags = new Set<string>();
  /** Values of the scene file for scripts, which know what is in them. */
  readonly properties: Record<string, any> = {};

  parent: NodeState | null = null;
  readonly children: NodeState[] = [];
  /** Null until the node is in a scene. It stays set after the node is destroyed. */
  tree: SceneTree | null = null;
  /** True from the call to `destroy()` on, also for the nodes below the destroyed one. */
  destroyed = false;
  /** True between the calls of `onReady` and `onDestroy`. */
  ready = false;
  enabled = true;
  runsWhenPaused = false;
  /** The same two together with the nodes above. See `refreshRunning`. */
  isOn = true;
  isUnpaused = false;
  /** What ends together with the node. */
  owned: Set<object> | null = null;
  /** The pool that gets the node back, if it came from one. */
  pool: NodePool<SceneNode> | null = null;

  /** Position, rotation, scale and skew inside the parent. See transform.ts for how bodies change it. */
  x = 0;
  y = 0;
  rotation = 0;
  scaleX = 1;
  scaleY = 1;
  skew = 0;
  /** Up to date only right after `worldMatrix(state)`. */
  readonly world = createAffine();
  /** Where the node was last drawn, with moving bodies between two steps. */
  readonly drawn = createAffine();

  z = 0;
  /** Its z replaces the one that comes from the parent. */
  layer: LayerState | null = null;
  visible = true;
  opacity = 1;
  /** Everything below it is drawn right after it, with nothing else in between. */
  drawsAsOne = false;
  effects: EffectList | null = null;
  mask: Node2D | null = null;

  /** The body that the node gets when it enters a scene. */
  bodyDef: BodyDef | null = null;
  body: Body<Node2D> | null = null;
  readonly seen: SeenPose = { x: 0, y: 0, rotation: 0, parent: createAffine() };

  sprite: Parts['sprite'] | null = null;
  text: Parts['text'] | null = null;
  drawing: Parts['drawing'] | null = null;
  animator: Parts['animator'] | null = null;
  timeline: Parts['timeline'] | null = null;
  mover: Parts['mover'] | null = null;
  camera: Parts['camera'] | null = null;
  audio: Parts['audio'] | null = null;
  particles: Parts['particles'] | null = null;
  trail: Parts['trail'] | null = null;
  tilemap: Parts['tilemap'] | null = null;
  parallax: Parts['parallax'] | null = null;
  light: Parts['light'] | null = null;
  occluder: Parts['occluder'] | null = null;
  navmesh: Parts['navmesh'] | null = null;
  agent: Parts['agent'] | null = null;
  path: Parts['path'] | null = null;
  follower: Parts['follower'] | null = null;
  pointer: Parts['pointer'] | null = null;
  /** Not null for an element of the user interface, which has no other part than a timeline. */
  ui: ElementState | null = null;
  /** The parts above that can be seen, from back to front, and those that do something. */
  visuals: readonly Visual[] = [];
  hooks: readonly PartHooks[] = [];

  /** The fields of its script that get a node when it enters a scene, with the name to look for and where that is written. */
  links: Map<string, { readonly name: string; readonly at: Place }> | null = null;
  /** The path of the node's script, for error messages. */
  script: string | null = null;
  /** Where the node was described, such as `scenes/level.scene: nodes[2]`, for error messages. */
  origin: string | null = null;

  constructor(node: SceneNode, name: string) {
    this.node = node;
    this.name = name;
  }

  /** The same node, for parts that only nodes in the world have. */
  get node2D(): Node2D {
    return this.node as Node2D;
  }

  /** Sets what the node's body is made from when it enters a scene. */
  setBodyDef(def: unknown, at: Place): void {
    checkBody(def, at);
    this.bodyDef = def as BodyDef;
  }

  own(thing: Owned): void {
    this.owned ??= new Set();
    // A node that plays a sound now and then must not collect them for ever.
    if (this.owned.size >= 64) {
      for (const each of this.owned) if (isOver(each)) this.owned.delete(each);
    }
    this.owned.add(thing);
  }

  /** Ends what the node owns. */
  endOwned(): void {
    const { owned } = this;
    this.owned = null;
    for (const thing of owned ?? []) endThing(thing);
  }
}

/** Something with an end, which a node can take care of with `node.own(…)`. */
export type Owned = (() => void) | { stop(): void } | { destroy(): void };

export function endThing(thing: object): void {
  if (typeof thing === 'function') thing();
  else if ('stop' in thing) (thing as { stop(): void }).stop();
  else (thing as { destroy(): void }).destroy();
}

function isOver(thing: object): boolean {
  const { active, playing, alive } = thing as { active?: unknown; playing?: unknown; alive?: unknown };
  return active === false || playing === false || alive === false;
}

/** Call when `enabled`, `runsWhenPaused` or the parent of a node has changed. */
export function refreshRunning(state: NodeState): void {
  const { parent } = state;
  const wasOn = state.isOn;
  state.isOn = state.enabled && (parent?.isOn ?? true);
  if (state.isOn !== wasOn && state.body !== null) state.body.enabled = state.isOn;
  state.isUnpaused = state.runsWhenPaused || (parent?.isUnpaused ?? false);
  for (const child of state.children) refreshRunning(child);
}
