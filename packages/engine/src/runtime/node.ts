import type { Body } from '../physics/types.ts';
import type { Vec2 } from '../math.ts';
import type { Camera } from './camera.ts';
import type { Exposed } from './expose.ts';
import { NodeState } from './node-state.ts';
import type { Scene } from './scene.ts';
import type { Sprite } from './sprite.ts';
import {
  afterMove,
  beforeMove,
  place,
  refresh,
  rescale,
  worldMatrix,
  worldRotation,
} from './transform.ts';

/** A point that acts on its node when it is changed. */
export interface LivePoint extends Vec2 {
  set(x: number, y: number): void;
}

class Position implements LivePoint {
  readonly #state: NodeState;

  constructor(state: NodeState) {
    this.#state = state;
  }

  get x(): number {
    refresh(this.#state);
    return this.#state.x;
  }

  set x(x: number) {
    refresh(this.#state);
    place(this.#state, x, this.#state.y, this.#state.rotation);
  }

  get y(): number {
    refresh(this.#state);
    return this.#state.y;
  }

  set y(y: number) {
    refresh(this.#state);
    place(this.#state, this.#state.x, y, this.#state.rotation);
  }

  set(x: number, y: number): void {
    refresh(this.#state);
    place(this.#state, x, y, this.#state.rotation);
  }
}

class Scale implements LivePoint {
  readonly #state: NodeState;

  constructor(state: NodeState) {
    this.#state = state;
  }

  get x(): number {
    return this.#state.scaleX;
  }

  set x(x: number) {
    rescale(this.#state, x, this.#state.scaleY);
  }

  get y(): number {
    return this.#state.scaleY;
  }

  set y(y: number) {
    rescale(this.#state, this.#state.scaleX, y);
  }

  set(x: number, y: number): void {
    rescale(this.#state, x, y);
  }
}

/** What a node can have besides its place in the scene. */
export type NodePart = 'sprite' | 'body' | 'camera';

/** The engine's side of a node. Not exported to scripts. */
export let stateOf: (node: Node2D) => NodeState;

/**
 * One thing in a scene. A script's default export is a class that extends this one, and the node
 * in the scene is an instance of it.
 *
 * A script that throws doesn't stop the game: the error is reported and the other nodes go on.
 */
export class Node2D {
  readonly #state: NodeState;

  /** Meters from the parent. Moving a node takes its body along at once, without colliding. */
  readonly position: LivePoint;
  /** Scales the sprite and the nodes below. The shapes of bodies keep their size. */
  readonly scale: LivePoint;

  /** Exposes fields like `@expose`, for languages without decorators. */
  static readonly exposed?: Exposed;

  static {
    stateOf = (node) => node.#state;
  }

  constructor(name = 'Node') {
    this.#state = new NodeState(this, name);
    this.position = new Position(this.#state);
    this.scale = new Scale(this.#state);
  }

  /** Called once, when all nodes of the scene exist. Nodes below this one come first. */
  onReady(): void {}

  /** Called before each picture. `dt` is the time since the last one, in seconds. */
  onUpdate(_dt: number): void {}

  /** Called before each physics step. `dt` is always 1/60 s. */
  onFixedUpdate(_dt: number): void {}

  /**
   * Called when the node is destroyed or its scene ends, if `onReady` was called. Nodes below
   * this one come first. The body and the parent can still be used here.
   */
  onDestroy(): void {}

  get name(): string {
    return this.#state.name;
  }

  set name(name: string) {
    this.#state.name = name;
  }

  hasTag(tag: string): boolean {
    return this.#state.tags.has(tag);
  }

  get tags(): Set<string> {
    return this.#state.tags;
  }

  /** Radians, clockwise on screen, relative to the parent. */
  get rotation(): number {
    refresh(this.#state);
    return this.#state.rotation;
  }

  set rotation(rotation: number) {
    refresh(this.#state);
    place(this.#state, this.#state.x, this.#state.y, rotation);
  }

  /** Where the node is in the world, as a new point that doesn't follow the node. */
  get worldPosition(): Vec2 {
    const { tx, ty } = worldMatrix(this.#state);
    return { x: tx, y: ty };
  }

  get worldRotation(): number {
    return worldRotation(this.#state);
  }

  /**
   * Higher is drawn later. It is added to the z of the parent, or to that of the node's layer if
   * the scene gives it one. At equal z, a node is drawn after its parent and its earlier siblings.
   */
  get z(): number {
    return this.#state.z;
  }

  set z(z: number) {
    this.#state.z = z;
  }

  /** A hidden node hides the nodes below it too. Scripts and bodies go on. */
  get visible(): boolean {
    return this.#state.visible;
  }

  set visible(visible: boolean) {
    this.#state.visible = visible;
  }

  /** Whether the node has this part. Bodies exist from `onReady` on. */
  has(part: NodePart): boolean {
    return this.#state[part] !== null;
  }

  /** Throws if the node has no sprite. */
  get sprite(): Sprite {
    return this.#state.sprite ?? this.#missing('sprite');
  }

  /** Throws if the node has no body. Bodies exist from `onReady` on. */
  get body(): Body<Node2D> {
    return this.#state.body ?? this.#missing('body');
  }

  /** Throws if the node has no camera. */
  get camera(): Camera {
    return this.#state.camera ?? this.#missing('camera');
  }

  #missing(part: NodePart): never {
    if (this.#state.tree === null) {
      throw new Error(
        `"${this.name}" has no ${part} yet. Use it in onReady or later, not in a constructor or ` +
          'the initial value of a field',
      );
    }
    throw new Error(
      `"${this.name}" has no ${part}. Add one to the node in the scene, or check has('${part}') first`,
    );
  }

  /** The scene that the node is in. Throws in a constructor, where there is none yet. */
  get scene(): Scene {
    if (this.#state.tree === null) {
      throw new Error(`"${this.name}" isn't in a scene yet. Use the scene in onReady or later`);
    }
    return this.#state.tree.scene;
  }

  get parent(): Node2D | null {
    return this.#state.parent?.node ?? null;
  }

  /** A copy of the list, so nodes can be added and destroyed while going through it. */
  get children(): readonly Node2D[] {
    return this.#state.children.map((child) => child.node);
  }

  /**
   * Puts a node below this one, taking it from its present parent if it has one. Its position,
   * rotation and scale stay the same numbers, now relative to this node. If this node is in a
   * scene and the other wasn't, its `onReady` runs before `add` returns.
   */
  add<T extends Node2D>(child: T): T {
    const parent = this.#state;
    const state = stateOf(child);
    if (state.parent === parent) return child;
    for (let above: NodeState | null = parent; above !== null; above = above.parent) {
      if (above === state) {
        throw new Error(`Can't add "${child.name}" to "${this.name}", which is itself or below it`);
      }
    }
    for (const { destroyed, name } of [parent, state]) {
      if (destroyed) {
        throw new Error(
          `Can't add "${child.name}" to "${this.name}", because "${name}" has been destroyed`,
        );
      }
    }
    if (state.tree !== null && state.tree !== parent.tree) {
      throw new Error(
        `Can't add "${child.name}" to "${this.name}", which isn't in the same scene. ` +
          `Add "${this.name}" to the scene first`,
      );
    }

    if (state.tree === null && parent.tree !== null) {
      detach(state);
      parent.tree.enter(parent, [state]);
      return child;
    }
    beforeMove(state);
    detach(state);
    state.parent = parent;
    parent.children.push(state);
    afterMove(state);
    parent.tree?.orderChanged();
    return child;
  }

  /**
   * Finds a node below this one. A name is looked for on all levels, and the nodes below a node
   * come before its next sibling. A path such as `Door/Handle` starts at this node's children.
   */
  find(nameOrPath: string): Node2D | null {
    const names = nameOrPath.split('/');
    const found =
      names.length === 1
        ? findName(this.#state, nameOrPath)
        : findPath(this.#state, names, 0);
    return found?.node ?? null;
  }

  /** False from the call to `destroy()` on. */
  get alive(): boolean {
    return !this.#state.destroyed;
  }

  /**
   * Destroys the node, its body and all nodes below it. From now on `alive` is false, no more
   * `onUpdate` or `onFixedUpdate` is called on them, and `find` doesn't find them. They leave the
   * scene, with `onDestroy`, when all nodes have had their turn.
   */
  destroy(): void {
    const state = this.#state;
    if (state.destroyed) return;
    if (state.tree?.root === this) throw new Error("The root of a scene can't be destroyed");
    markDestroyed(state);
    if (state.tree === null) detach(state);
    else state.tree.removeLater(state);
  }
}

function markDestroyed(state: NodeState): void {
  state.destroyed = true;
  for (const child of state.children) markDestroyed(child);
}

/** Takes a node out of the list of its parent. */
export function detach(state: NodeState): void {
  if (state.parent === null) return;
  const { children } = state.parent;
  children.splice(children.indexOf(state), 1);
  state.parent = null;
}

function findName(state: NodeState, name: string): NodeState | null {
  for (const child of state.children) {
    if (child.destroyed) continue;
    const found = child.name === name ? child : findName(child, name);
    if (found !== null) return found;
  }
  return null;
}

function findPath(state: NodeState, names: readonly string[], level: number): NodeState | null {
  if (level === names.length) return state;
  for (const child of state.children) {
    if (child.destroyed || child.name !== names[level]) continue;
    const found = findPath(child, names, level + 1);
    if (found !== null) return found;
  }
  return null;
}
