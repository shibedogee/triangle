import { NameError } from '../errors.ts';
import type { Vec2 } from '../math.ts';
import { compose, poseToLocal } from './affine.ts';
import { makeJoints } from './body-joints.ts';
import { asDrawOrder } from './draw-order.ts';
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
export interface NodeFilter<T extends SceneNode = Node2D> {
  readonly tag?: string;
  /** Has this part. */
  readonly component?: PartName;
  /** Has this script or one that extends it, or is of this class, such as `Button`. */
  readonly script?: abstract new (...args: never[]) => T;
}

/** The engine's side of a node. Not exported to scripts. */
export let stateOf: (node: SceneNode) => NodeState;

/** Puts a new instance in the place of a node's old one. Both then are the same node. See reload.ts. */
export let replaceInstance: (state: NodeState, node: SceneNode) => void;

/** The engine's own classes of nodes. All others are scripts, which extend one of them. */
const ENGINE_CLASSES = new Set<unknown>();

export function addEngineClass(type: abstract new (...args: never[]) => SceneNode): void {
  ENGINE_CLASSES.add(type);
  forClassBodies(type.prototype);
}

let isNode: (value: object) => boolean;

/**
 * CoffeeScript writes `visible: false` in a class body as `Script.prototype.visible = false`, which no
 * node is there for yet. It is kept in the class, where `takeFields` finds it.
 */
function forClassBodies(prototype: object): void {
  for (const [name, property] of Object.entries(Object.getOwnPropertyDescriptors(prototype))) {
    const { set } = property;
    if (set === undefined) continue;
    property.set = function (this: object, value: unknown) {
      if (isNode(this)) set.call(this, value);
      else Object.defineProperty(this, name, { value, configurable: true, enumerable: true, writable: true });
    };
    Object.defineProperty(prototype, name, property);
  }
}

/** The class of the engine that a node is made of, or that its script extends. */
export function engineClassOf(type: Function | null): typeof SceneNode {
  for (let each = type; each !== null; each = Object.getPrototypeOf(each) as Function | null) {
    if (ENGINE_CLASSES.has(each)) return each as typeof SceneNode;
  }
  return SceneNode;
}

/**
 * What everything in a scene has. There are two kinds: `Node2D` is in the world, and the elements of
 * the user interface, such as `Button`, are on the screen in front of it.
 *
 * A script that throws doesn't stop the game: the error is reported and the other nodes go on.
 */
export abstract class SceneNode {
  #state: NodeState;

  /** Scales the picture and the nodes below. The shapes of bodies keep their size. */
  readonly scale: LivePoint;

  /** Exposes fields like `@expose`, for languages without decorators. */
  static readonly exposed?: Exposed;

  static {
    stateOf = (node) => node.#state;
    isNode = (value) => #state in value;
    forClassBodies(this.prototype);
    replaceInstance = (state, node) => {
      const old = state.node;
      const { scale } = old;
      node.#state = state;
      state.node = node;
      Object.assign(node, { scale }, old instanceof Node2D && { position: old.position });
    };
  }

  constructor(name = 'Node') {
    this.#state = new NodeState(this, name);
    this.scale = new Scale(this.#state);
    if (!ENGINE_CLASSES.has(new.target)) copySharedFields(this);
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

  /**
   * Higher is drawn later. It is added to the z of the parent, or to that of the node's own layer.
   * At equal z, a node is drawn after its parent and its earlier siblings.
   *
   * It is always a whole number from -32768 to 32767. Others are rounded, and stop at these limits.
   */
  get z(): number {
    return this.#state.z;
  }

  set z(z: number) {
    this.#state.z = asDrawOrder(z);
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

  get parent(): SceneNode | null {
    return this.#state.parent?.node ?? null;
  }

  /** A copy of the list, so nodes can be added and destroyed while going through it. */
  get children(): readonly SceneNode[] {
    return this.#state.children.map((child) => child.node);
  }

  /**
   * Puts a node below this one, taking it from its present parent if it has one. Its position,
   * rotation, scale and skew stay the same numbers, now relative to this node. If this node is in a
   * scene and the other wasn't, its `onReady` runs before `add` returns.
   */
  add<T extends SceneNode>(child: T): T {
    const parent = this.#state;
    const state = stateOf(child);
    if (state.parent === parent) return child;
    takeFields(child, engineClassOf(child.constructor));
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
  find<T extends SceneNode = Node2D>(nameOrPath: string): T | null {
    const names = nameOrPath.split('/');
    const found =
      names.length === 1
        ? findName(this.#state, nameOrPath)
        : findPath(this.#state, names, 0);
    return (found?.node as SceneNode | undefined as T | undefined) ?? null;
  }

  /** All nodes below this one that fit, in the order of the scene tree. */
  findAll<T extends SceneNode = Node2D>(filter: NodeFilter<T>): T[] {
    const found: SceneNode[] = [];
    collect(this.#state, filter, found);
    return found as SceneNode[] as T[];
  }

  /**
   * Destroys the node, its body and all nodes below it. From now on `alive` is false, no more
   * `onUpdate` or `onFixedUpdate` is called on them, and `find` doesn't find them. They leave the
   * scene, with `onDestroy`, when all nodes have had their turn.
   */
  destroy(): void {
    const state = this.#state;
    if (state.destroyed) return;
    if (state.tree !== null && state === stateOf(state.tree.root)) throw new Error("The root of a scene can't be destroyed");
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
    if (state.ui !== null && component !== 'timeline') {
      throw new Error(
        `"${this.name}" is a ${state.ui.type}, which is on the screen and can't have a ${component}. ` +
          'Give it to a node in the world',
      );
    }
    const at = new Place(`"${this.name}"`);
    this.removeComponent(component);
    if (component === 'body') {
      state.setBodyDef(def, at.key('body'));
      state.tree?.createBody(state);
      if (state.body === null) {
        throw new Error(`"${this.name}" isn't in a scene yet, so its body can't be used. Add it first`);
      }
      makeJoints(state.tree!.world, state);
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

  /** Animations that change properties of the node and of others. */
  get timeline(): Parts['timeline'] {
    return partOf(this, 'timeline');
  }
}

/**
 * One thing in the world. A script's default export is a class that extends this one, or the class of
 * an element of the user interface, and the node in the scene is an instance of it.
 */
export class Node2D extends SceneNode {
  /** Meters from the parent. Moving a node takes its body along at once, without colliding. */
  readonly position: LivePoint;

  static {
    addEngineClass(this);
  }

  constructor(name = 'Node') {
    super(name);
    this.position = new Position(stateOf(this));
  }

  override get parent(): Node2D | null {
    return super.parent as Node2D | null;
  }

  override get children(): readonly Node2D[] {
    return super.children as readonly Node2D[];
  }

  /** Where the node is in the world, as a new point that doesn't follow the node. */
  get worldPosition(): Vec2 {
    const { tx, ty } = worldMatrix(stateOf(this));
    return { x: tx, y: ty };
  }

  get worldRotation(): number {
    return worldRotation(stateOf(this));
  }

  /** Puts the node at a place in the world, whatever its parent is. */
  setWorldPosition(x: number, y: number): void {
    placeInWorld(stateOf(this), x, y, worldRotation(stateOf(this)));
  }

  /** Turns the node so that its right side points to a place in the world. */
  lookAt(x: number, y: number): void {
    const { tx, ty } = worldMatrix(stateOf(this));
    if (x !== tx || y !== ty) placeInWorld(stateOf(this), tx, ty, Math.atan2(y - ty, x - tx));
  }

  /** Changes a point in the world into one relative to this node. */
  toLocal(x: number, y: number): Vec2 {
    const local = { x: 0, y: 0, rotation: 0 };
    poseToLocal(local, worldMatrix(stateOf(this)), { x, y, rotation: 0 });
    return { x: local.x, y: local.y };
  }

  /** Changes a point relative to this node into one in the world. */
  toWorld(x: number, y: number): Vec2 {
    const at = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    compose(at, worldMatrix(stateOf(this)), x, y, 0, 1, 1);
    return { x: at.tx, y: at.ty };
  }

  /** The drawing layer, or null to be on the one of the parent. */
  get layer(): string | null {
    return stateOf(this).layer?.name ?? null;
  }

  set layer(name: string | null) {
    stateOf(this).layer = name === null ? null : findLayer(current('node.layer').graphics.layers, name);
  }

  /**
   * Keeps the node and everything below it together, for a character that is made of parts: nothing
   * else is drawn between them. Among others, only the z and the place of this node count. The z of
   * those below puts them in order among themselves.
   */
  get drawsAsOne(): boolean {
    return stateOf(this).drawsAsOne;
  }

  set drawsAsOne(drawsAsOne: boolean) {
    stateOf(this).drawsAsOne = drawsAsOne;
  }

  /** Changes how the node and everything below it look, such as a glow. The first runs first. */
  get effects(): EffectList {
    return (stateOf(this).effects ??= new EffectList());
  }

  /** Draws this node and those below only where the picture of another node is. */
  get mask(): Node2D | null {
    return stateOf(this).mask;
  }

  set mask(mask: Node2D | null) {
    stateOf(this).mask = mask;
  }

  /** The node's image. */
  get sprite(): Parts['sprite'] {
    return partOf(this, 'sprite');
  }

  /** The node's text. */
  get text(): Parts['text'] {
    return partOf(this, 'text');
  }

  /** The animations of the node's image. */
  get animator(): Parts['animator'] {
    return partOf(this, 'animator');
  }

  /** The lines and shapes that scripts draw at the node. */
  get drawing(): Parts['drawing'] {
    return partOf(this, 'drawing');
  }

  /** The node's physics body. Bodies exist from `onReady` on. */
  get body(): Parts['body'] {
    return partOf(this, 'body');
  }

  /** Moves the node along the ground and walls. */
  get mover(): Parts['mover'] {
    return partOf(this, 'mover');
  }

  /** The small pictures that the node sends out. */
  get particles(): Parts['particles'] {
    return partOf(this, 'particles');
  }

  /** The ribbon that follows the node. */
  get trail(): Parts['trail'] {
    return partOf(this, 'trail');
  }

  /** The node's grid of tiles. */
  get tilemap(): Parts['tilemap'] {
    return partOf(this, 'tilemap');
  }

  /** The light at the node. */
  get light(): Parts['light'] {
    return partOf(this, 'light');
  }

  /** The shadow that the node casts. */
  get occluder(): Parts['occluder'] {
    return partOf(this, 'occluder');
  }

  /** The area to walk in, for those who find their way. */
  get navmesh(): Parts['navmesh'] {
    return partOf(this, 'navmesh');
  }

  /** Walks the node to a place by itself. */
  get agent(): Parts['agent'] {
    return partOf(this, 'agent');
  }

  /** The line that others can follow. */
  get path(): Parts['path'] {
    return partOf(this, 'path');
  }

  /** Takes the node along a path. */
  get follower(): Parts['follower'] {
    return partOf(this, 'follower');
  }

  /** Clicks, touches and drags on the node. */
  get pointer(): Parts['pointer'] {
    return partOf(this, 'pointer');
  }

  /** The sound at the node. */
  get audio(): Parts['audio'] {
    return partOf(this, 'audio');
  }

  /** The node's camera. */
  get camera(): Parts['camera'] {
    return partOf(this, 'camera');
  }

  /** How the node moves against the camera. */
  get parallax(): Parts['parallax'] {
    return partOf(this, 'parallax');
  }
}

/** A part of a node, or an error that says that there is none. */
function partOf<K extends PartName>(node: SceneNode, name: K): Parts[K] {
  const state = stateOf(node);
  const part = state[name];
  if (part !== null) return part as Parts[K];
  if (state.tree === null) {
    throw new Error(
      `"${node.name}" has no ${name} yet. Use it in onReady or later, not in a constructor or ` +
        'the initial value of a field',
    );
  }
  throw new NameError(
    `"${node.name}" has no ${name}. Add one to the node in the scene, or check has('${name}') first`,
    'part', name, [], { node: node.name },
  );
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
export function findNear(state: NodeState, nameOrPath: string): SceneNode | null {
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

function collect(state: NodeState, filter: NodeFilter<SceneNode>, found: SceneNode[]): void {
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
