import type { Point } from '../math.ts';
import { toVec2 } from '../math.ts';
import { buildNode } from './build-node.ts';
import { Place } from './files/check.ts';
import { type NodeDef, readNode } from './files/scene-file.ts';
import type { Node2D, NodeFilter } from './node.ts';
import type { NodeContext } from './parts.ts';
import type { ScenePhysics } from './physics.ts';
import type { SceneTree } from './scene-tree.ts';

/** Where and how to put a new node, in place of what its description says. */
export interface SpawnOptions {
  /** Default the top of the scene. */
  readonly parent?: Node2D;
  /** Meters from the parent. */
  readonly position?: Point;
  /** Radians, relative to the parent. */
  readonly rotation?: number;
  readonly name?: string;
  readonly layer?: string;
  /** Values for fields that the script exposes. */
  readonly props?: Readonly<Record<string, unknown>>;
}

/** What `scene.spawn` and pools make nodes from: the path of a prefab, or a description. */
export type NodeSource = string | NodeDef;

export interface SceneInfo {
  readonly name: string;
  /** The file it was loaded from. */
  readonly path: string;
  /** What `Scenes.load` was given for it. */
  readonly data: unknown;
}

/** A running scene, as scripts see it: `this.scene`. */
export class Scene implements SceneInfo {
  readonly name: string;
  readonly path: string;
  readonly data: unknown;
  /** The scene's physics world. */
  readonly physics: ScenePhysics;
  readonly #tree: SceneTree;
  readonly #context: NodeContext;

  constructor({ name, path, data }: SceneInfo, tree: SceneTree, physics: ScenePhysics, context: NodeContext) {
    this.name = name;
    this.path = path;
    this.data = data;
    this.physics = physics;
    this.#tree = tree;
    this.#context = context;
  }

  /** The node that all others are below. */
  get root(): Node2D {
    return this.#tree.root;
  }

  /** Finds a node by its name, or by its path from the top of the scene. See `Node2D.find`. */
  find<T extends Node2D = Node2D>(nameOrPath: string): T | null {
    return this.root.find<T>(nameOrPath);
  }

  /** All nodes of the scene that fit, in the order of the scene tree. */
  findAll<T extends Node2D = Node2D>(filter: NodeFilter<T>): T[] {
    return this.root.findAll(filter);
  }

  /**
   * Makes a node from a prefab or a description. Its `onReady` has run when this returns, and its
   * first `onUpdate` comes in the next frame. Files that the scene doesn't use have to be loaded
   * with `preload` before.
   */
  spawn<T extends Node2D = Node2D>(what: NodeSource, options: SpawnOptions = {}): T {
    const { at, def } = describe(what, options, this.#context);
    const { parent = this.root } = options;
    return parent.add(buildNode(def, at, this.#context)) as T;
  }

  /** Loads everything that these prefabs and descriptions use. */
  async preload(...what: readonly NodeSource[]): Promise<void> {
    const at = new Place('scene.preload');
    const { assets } = this.#context;
    const paths = what.filter((each) => typeof each === 'string');
    const defs = what.filter((each) => typeof each !== 'string');
    defs.forEach((def) => readNode(def, at.index(what.indexOf(def))));
    await Promise.all([assets.load(paths), assets.loadFor(defs, String(at))]);
  }
}

/** Puts what the options say into the description. */
export function describe(
  what: NodeSource,
  { position, rotation, name, layer, props }: SpawnOptions,
  { assets }: NodeContext,
): { readonly at: Place; readonly def: NodeDef } {
  const isPath = typeof what === 'string';
  const at = new Place(isPath ? what : 'scene.spawn');
  const base = isPath ? assets.expand(assets.prefab(what), at) : assets.expand(readNode(what, at), at);
  if (props !== undefined && base.script === undefined) {
    throw new Error(`"${base.name}" has no script that could take the props`);
  }
  const point = position && toVec2(position);
  const def: NodeDef = {
    ...base,
    ...(point && { position: [point.x, point.y] }),
    ...(rotation !== undefined && { rotation }),
    ...(name !== undefined && { name }),
    ...(layer !== undefined && { layer }),
    ...(props && base.script && { script: { ...base.script, props: { ...base.script.props, ...props } } }),
  };
  return { at, def };
}
