import type { Vec2 } from '../math.ts';
import { compose, poseToLocal } from './affine.ts';
import { EffectList } from './effects.ts';
import type { Exposed } from './expose.ts';
import { Place } from './files/check.ts';
import { findLayer } from './graphics.ts';
import { endThing, NodeState, type Owned, refreshRunning } from './node-state.ts';
import { type LivePoint, Position, Scale } from './live-point.ts';
import { makePart, type PartDefs, type PartName, type Parts, setPart } from './parts.ts';
import { current } from './running.ts';
import type { Scene } from './scene.ts';
import type { Timer } from './time.ts';
import type { Tween, TweenOptions, TweenValues } from './tween.ts';
import { copySharedFields, takeFields } from './script-fields.ts';
import {
  afterMove,
  beforeMove,
  place,
  placeInWorld,
  refresh,
  reshape,
  worldMatrix,
  worldRotation,
} from './transform.ts';

export type { LivePoint };

/** Which nodes `findAll` returns. A node has to fit everything that is given. */
export interface NodeFilter<T extends Node2D = Node2D> {
  readonly tag?: string;
  /** Has this part. */
  readonly component?: PartName;
  /** Has this script, or one that extends it. */
  readonly script?: abstract new (...args: never[]) => T;
}

/** The engine's side of a node. Not exported to scripts. */
export let stateOf: (node: Node2D) => NodeState;

/** Puts a new instance in the place of a node's old one. Both then are the same node. See reload.ts. */
export let replaceInstance: (state: NodeState, node: Node2D) => void;

/**
 * One thing in a scene. A script's default export is a class that extends this one, and the node
 * in the scene is an instance of it.
 *
 * A script that throws doesn't stop the game: the error is reported and the other nodes go on.
 */
export class Node2D {
  #state: NodeState;

  /** Meters from the parent. Moving a node takes its body along at once, without colliding. */
  readonly position: LivePoint;
  /** Scales the picture and the nodes below. The shapes of bodies keep their size. */
  readonly scale: LivePoint;

  /** Exposes fields like `@expose`, for languages without decorators. */
  static readonly exposed?: Exposed;

  static {
    stateOf = (node) => node.#state;
    replaceInstance = (state, node) => {
      const old = state.node;
      const { position, scale } = old;
      node.#state = state;
      state.node = node;
      Object.assign(node, { position, scale });
    };
  }

  constructor(name = 'Node') {
    this.#state = new NodeState(this, name);
    this.position = new Position(this.#state);
    this.scale = new Scale(this.#state);
    if (new.target !== Node2D) copySharedFields(this);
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

  /**
   * Called instead of `onReady` when the script was changed while the game plays in the editor.
   * The new instance already has the values of the old one's fields, except `#private` ones.
   */
  onHotReload(): void {
    this.onReady();
  }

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

  get properties(): Record<string, any> {
    return this.#state.properties;
  }

  /** False from the call to `destroy()` on. */
  get alive(): boolean {
    return !this.#state.destroyed;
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

  /**
   * Leans the picture and the nodes below over: radians by which the y axis is turned further than
   * the x axis. A positive one moves the top to the right. The shapes of bodies stay as they are.
   */
  get skew(): number {
    return this.#state.skew;
  }

  set skew(skew: number) {
    reshape(this.#state, this.#state.scaleX, this.#state.scaleY, skew);
  }

  /** Where the node is in the world, as a new point that doesn't follow the node. */
  get worldPosition(): Vec2 {
    const { tx, ty } = worldMatrix(this.#state);
    return { x: tx, y: ty };
  }

  get worldRotation(): number {
    return worldRotation(this.#state);
  }

  /** Puts the node at a place in the world, whatever its parent is. */
  setWorldPosition(x: number, y: number): void {
    placeInWorld(this.#state, x, y, worldRotation(this.#state));
  }

  /** Turns the node so that its right side points to a place in the world. */
  lookAt(x: number, y: number): void {
    const { tx, ty } = worldMatrix(this.#state);
    if (x !== tx || y !== ty) placeInWorld(this.#state, tx, ty, Math.atan2(y - ty, x - tx));
  }

  /** Changes a point in the world into one relative to this node. */
  toLocal(x: number, y: number): Vec2 {
    const local = { x: 0, y: 0, rotation: 0 };
    poseToLocal(local, worldMatrix(this.#state), { x, y, rotation: 0 });
    return { x: local.x, y: local.y };
  }

  /** Changes a point relative to this node into one in the world. */
  toWorld(x: number, y: number): Vec2 {
    const at = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    compose(at, worldMatrix(this.#state), x, y, 0, 1, 1);
    return { x: at.tx, y: at.ty };
  }

  /** A hidden node hides the nodes below it too. Scripts and bodies go on. */
  get visible(): boolean {
    return this.#state.visible;
  }

  set visible(visible: boolean) {
    this.#state.visible = visible;
  }

  /** Fades the node and everything below it as one picture. 0 is invisible, 1 is solid. */
  get opacity(): number {
    return this.#state.opacity;
  }

  set opacity(opacity: number) {
    this.#state.opacity = Math.min(Math.max(opacity, 0), 1);
  }

  /** The drawing layer, or null to be on the one of the parent. */
  get layer(): string | null {
    return this.#state.layer?.name ?? null;
  }

  set layer(name: string | null) {
    this.#state.layer = name === null ? null : findLayer(current('node.layer').graphics.layers, name);
  }

  /**
   * Higher is drawn later. It is added to the z of the parent, or to that of the node's own layer.
   * At equal z, a node is drawn after its parent and its earlier siblings.
   */
  get z(): number {
    return this.#state.z;
  }

  set z(z: number) {
    this.#state.z = z;
  }

  /**
   * Keeps the node and everything below it together, for a character that is made of parts: nothing
   * else is drawn between them. Among others, only the z and the place of this node count. The z of
   * those below puts them in order among themselves.
   */
  get drawsAsOne(): boolean {
    return this.#state.drawsAsOne;
  }

  set drawsAsOne(drawsAsOne: boolean) {
    this.#state.drawsAsOne = drawsAsOne;
  }

  /** Changes how the node and everything below it look, such as a glow. The first runs first. */
  get effects(): EffectList {
    return (this.#state.effects ??= new EffectList());
  }

  /** Draws this node and those below only where the picture of another node is. */
  get mask(): Node2D | null {
    return this.#state.mask;
  }

  set mask(mask: Node2D | null) {
    this.#state.mask = mask;
  }

  /** False stops `onUpdate`, `onFixedUpdate`, timers and tweens here and below. It stays visible. */
  get enabled(): boolean {
    return this.#state.enabled;
  }

  set enabled(enabled: boolean) {
    this.#state.enabled = enabled;
    refreshRunning(this.#state);
  }

  /** True lets this node and those below go on while the game is paused, as a pause menu must. */
  get runsWhenPaused(): boolean {
    return this.#state.runsWhenPaused;
  }

  set runsWhenPaused(runs: boolean) {
    this.#state.runsWhenPaused = runs;
    refreshRunning(this.#state);
  }

  /** Calls the function once, after this many seconds, unless the node is destroyed before. */
  after(seconds: number, callback: () => void): Timer {
    return current('node.after').time.timer(seconds, callback, false, this.#state);
  }

  /** Calls the function every so many seconds, for as long as the node exists. */
  every(seconds: number, callback: () => void): Timer {
    return current('node.every').time.timer(seconds, callback, true, this.#state);
  }

  /** If the node is destroyed before the time is over, the code after `await` never runs. */
  wait(seconds: number): Promise<void> {
    return current('node.wait').time.wait(seconds, this.#state);
  }

  /** `await this.nextFrame()` goes on in the next frame. Ends with the node, as `wait` does. */
  nextFrame(): Promise<void> {
    return current('node.nextFrame').time.nextFrame(this.#state);
  }

  /** Changes numbers smoothly: `this.tween(this.position, { x: 5 }, { duration: 0.3 })`. */
  tween<T extends object>(target: T, to: TweenValues<T>, options?: TweenOptions): Tween {
    return current('node.tween').tweens.to(target, to, options, this.#state);
  }

  /** Ends something together with this node: a listener, a tween, a voice, another node. */
  own<T extends Owned>(thing: T): T {
    if (this.#state.destroyed) endThing(thing);
    else this.#state.own(thing);
    return thing;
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
   * rotation, scale and skew stay the same numbers, now relative to this node. If this node is in a
   * scene and the other wasn't, its `onReady` runs before `add` returns.
   */
  add<T extends Node2D>(child: T): T {
    const parent = this.#state;
    const state = stateOf(child);
    if (state.parent === parent) return child;
    takeFields(child, Node2D);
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
    refreshRunning(state);
    afterMove(state);
    parent.tree?.orderChanged();
    return child;
  }

  /**
   * Finds a node below this one. A name is looked for on all levels, and the nodes below a node
   * come before its next sibling. A path such as `Door/Handle` starts at this node's children.
   */
  find<T extends Node2D = Node2D>(nameOrPath: string): T | null {
    const names = nameOrPath.split('/');
    const found =
      names.length === 1
        ? findName(this.#state, nameOrPath)
        : findPath(this.#state, names, 0);
    return (found?.node as T | undefined) ?? null;
  }

  /** All nodes below this one that fit, in the order of the scene tree. */
  findAll<T extends Node2D = Node2D>(filter: NodeFilter<T>): T[] {
    const found: Node2D[] = [];
    collect(this.#state, filter, found);
    return found as T[];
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

  /** Whether the node has this part. Bodies exist from `onReady` on. */
  has(component: PartName): boolean {
    return this.#state[component] !== null;
  }

  /** Gives the node a part, in place of the one of that kind that it has. */
  addComponent<K extends PartName>(component: K, def?: PartDefs[K]): Parts[K] {
    const state = this.#state;
    const at = new Place(`"${this.name}"`);
    this.removeComponent(component);
    if (component === 'body') {
      state.setBodyDef(def, at.key('body'));
      state.tree?.createBody(state);
      if (state.body === null) {
        throw new Error(`"${this.name}" isn't in a scene yet, so its body can't be used. Add it first`);
      }
    } else {
      const { context } = current('node.addComponent').scenes;
      makePart(component as Exclude<PartName, 'body'>, def ?? {}, state, at, context);
      if (state.ready) {
        const added = state.hooks.find((part) => part === state[component]);
        added?.link?.((name) => findNear(state, name));
        added?.enter?.();
      }
    }
    state.tree?.orderChanged();
    return state[component] as Parts[K];
  }

  /** Takes a part away. Does nothing if the node doesn't have it. */
  removeComponent(component: PartName): void {
    const state = this.#state;
    if (component === 'body') {
      if (state.body !== null) refresh(state);
      state.body?.destroy();
      state.body = null;
      state.bodyDef = null;
    } else {
      if (state.ready) state.hooks.find((part) => part === state[component])?.leave?.();
      setPart(state, component, null);
    }
    state.tree?.orderChanged();
  }

  #part<K extends PartName>(name: K): Parts[K] {
    const part = this.#state[name];
    if (part !== null) return part as Parts[K];
    if (this.#state.tree === null) {
      throw new Error(
        `"${this.name}" has no ${name} yet. Use it in onReady or later, not in a constructor or ` +
          'the initial value of a field',
      );
    }
    throw new Error(
      `"${this.name}" has no ${name}. Add one to the node in the scene, or check has('${name}') first`,
    );
  }

  /** The node's image. */
  get sprite(): Parts['sprite'] {
    return this.#part('sprite');
  }

  /** The node's text. */
  get text(): Parts['text'] {
    return this.#part('text');
  }

  /** The animations of the node's image. */
  get animator(): Parts['animator'] {
    return this.#part('animator');
  }

  /** Animations that change properties of the node and of others. */
  get timeline(): Parts['timeline'] {
    return this.#part('timeline');
  }

  /** The lines and shapes that scripts draw at the node. */
  get drawing(): Parts['drawing'] {
    return this.#part('drawing');
  }

  /** The node's physics body. Bodies exist from `onReady` on. */
  get body(): Parts['body'] {
    return this.#part('body');
  }

  /** Moves the node along the ground and walls. */
  get mover(): Parts['mover'] {
    return this.#part('mover');
  }

  /** The small pictures that the node sends out. */
  get particles(): Parts['particles'] {
    return this.#part('particles');
  }

  /** The ribbon that follows the node. */
  get trail(): Parts['trail'] {
    return this.#part('trail');
  }

  /** The node's grid of tiles. */
  get tilemap(): Parts['tilemap'] {
    return this.#part('tilemap');
  }

  /** The light at the node. */
  get light(): Parts['light'] {
    return this.#part('light');
  }

  /** The shadow that the node casts. */
  get occluder(): Parts['occluder'] {
    return this.#part('occluder');
  }

  /** Walks the node to a place by itself. */
  get agent(): Parts['agent'] {
    return this.#part('agent');
  }

  /** The line that others can follow. */
  get path(): Parts['path'] {
    return this.#part('path');
  }

  /** Takes the node along a path. */
  get follower(): Parts['follower'] {
    return this.#part('follower');
  }

  /** The node as an element of the user interface. */
  get ui(): Parts['ui'] {
    return this.#part('ui');
  }

  /** Clicks, touches and drags on the node. */
  get pointer(): Parts['pointer'] {
    return this.#part('pointer');
  }

  /** The sound at the node. */
  get audio(): Parts['audio'] {
    return this.#part('audio');
  }

  /** The node's camera. */
  get camera(): Parts['camera'] {
    return this.#part('camera');
  }

  /** How the node moves against the camera. */
  get parallax(): Parts['parallax'] {
    return this.#part('parallax');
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

/** Looks below the node, then below its parent, and so on, so that what is near is found first. */
export function findNear(state: NodeState, nameOrPath: string): Node2D | null {
  for (let from: NodeState | null = state; from !== null; from = from.parent) {
    const found = from.node.find(nameOrPath);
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

function collect(state: NodeState, filter: NodeFilter, found: Node2D[]): void {
  const { tag, component, script } = filter;
  for (const child of state.children) {
    if (child.destroyed) continue;
    if (
      (tag === undefined || child.tags.has(tag)) &&
      (component === undefined || child[component] !== null) &&
      (script === undefined || child.node instanceof script)
    ) {
      found.push(child.node);
    }
    collect(child, filter, found);
  }
}
