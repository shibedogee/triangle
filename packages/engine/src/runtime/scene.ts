import type { Vec2 } from '../math.ts';
import type { Texture } from '../render/types.ts';
import { buildNode, type NodeContext } from './build-node.ts';
import { Place } from './files/check.ts';
import { type NodeDef, readNode, type SceneFile } from './files/scene-file.ts';
import { type Node2D, stateOf } from './node.ts';
import type { ScenePhysics } from './physics.ts';
import type { SceneTree } from './scene-tree.ts';

/** Where to put a new node, in place of what its description says. */
export interface SpawnOptions {
  /** Default the top of the scene. */
  readonly parent?: Node2D;
  /** Meters from the parent. */
  readonly position?: Readonly<Vec2>;
  /** Radians, relative to the parent. */
  readonly rotation?: number;
}

/** The running scene, as scripts see it: `this.scene`. */
export class Scene {
  readonly name: string;
  readonly physics: ScenePhysics;
  readonly #tree: SceneTree;
  readonly #context: NodeContext;

  constructor(
    name: string,
    tree: SceneTree,
    physics: ScenePhysics,
    context: NodeContext,
  ) {
    this.name = name;
    this.physics = physics;
    this.#tree = tree;
    this.#context = context;
  }

  /** The node that all others are below. */
  get root(): Node2D {
    return this.#tree.root;
  }

  /** Finds a node by its name, or by its path from the top of the scene. See `Node2D.find`. */
  find(nameOrPath: string): Node2D | null {
    return this.root.find(nameOrPath);
  }

  /**
   * Makes a node from a description like those in scene files. Its `onReady` has run when this returns, and its first `onUpdate` comes in the next frame. Images
   * and scripts that the scene file doesn't use have to be loaded with `preload` before.
   */
  spawn(def: NodeDef, { parent = this.root, position, rotation }: SpawnOptions = {}): Node2D {
    const at = new Place('scene.spawn');
    const placed = {
      ...def,
      ...(position && { position: [position.x, position.y] }),
      ...(rotation !== undefined && { rotation }),
    };
    return parent.add(buildNode(readNode(placed, at), at, this.#context));
  }

  /** Loads the images and scripts that these nodes and those below them use. */
  async preload(...defs: readonly NodeDef[]): Promise<void> {
    const at = new Place('scene.preload');
    defs.forEach((def, index) => readNode(def, at.index(index)));
    await this.#context.assets.loadFor(defs, String(at));
  }

  /** Loads an image, for example to change `sprite.texture`. Each file is loaded once. */
  loadTexture(path: string): Promise<Texture> {
    return this.#context.assets.loadTexture(path);
  }
}

/** Fills a new scene with the nodes of its file. */
export function openScene(
  tree: SceneTree,
  scene: SceneFile,
  file: string,
  context: NodeContext,
): void {
  const at = new Place(file).key('nodes');
  const nodes = scene.nodes.map((def, index) => buildNode(def, at.index(index), context));
  tree.enter(stateOf(tree.root), nodes.map(stateOf));
}
