import type { Body, PhysicsWorld } from '../physics/types.ts';
import { angleToWorld } from './affine.ts';
import { makeJoints } from './body-joints.ts';
import { FileError, Place } from './files/check.ts';
import { detach, findNear, Node2D, SceneNode, stateOf } from './node.ts';
import { Author } from './running.ts';
import { type NodeState, refreshRunning } from './node-state.ts';
import type { Scene } from './scene.ts';
import type { ScriptErrors } from './script-errors.ts';
import { type FrameTime, timeFor } from './time.ts';
import { adoptBody, parentMatrix, refresh, syncBody, worldMatrix } from './transform.ts';

/** The node and all nodes below it, parents first. */
export function listDown(state: NodeState, list: NodeState[] = []): NodeState[] {
  list.push(state);
  for (const child of state.children) listDown(child, list);
  return list;
}

/** The same, with children before their parents. */
function listUp(state: NodeState, list: NodeState[] = []): NodeState[] {
  for (const child of state.children) listUp(child, list);
  list.push(state);
  return list;
}

function isVisible(state: NodeState): boolean {
  return state.visible && state.isOn && (state.parent === null || isVisible(state.parent));
}

/** Whether the camera of a node, if it has one, draws on the screen and not on a texture. */
const isForScreen = ({ camera }: NodeState): boolean => camera !== null && camera.texture === null;

/** Gives the fields of a script the nodes that the scene file names. */
function linkFields(state: NodeState): void {
  for (const [key, { name, at }] of state.links ?? []) {
    const node = findNear(state, name) ?? at.fail(`names the node "${name}", which isn't in the scene`, undefined, { kind: 'node', name, known: [] });
    try {
      (state.node as unknown as Record<string, unknown>)[key] = node;
    } catch (error) {
      // Fields in Dart have a type.
      at.fail(`doesn't fit: ${error instanceof Error ? error.message : String(error)}`, error);
    }
  }
}

/** Destroys the node's body. Whoever still holds the node finds it where the body was last. */
function leaveBehind(state: NodeState): void {
  refresh(state);
  state.body?.destroy();
}

/**
 * The nodes of a running scene, and what happens to all of them at once: hooks, bodies, and
 * leaving. Hooks can add, move and destroy nodes at any time, so nothing here goes through a list
 * of children while a hook runs.
 */
export class SceneTree {
  readonly root = new Node2D('Root');
  readonly #scene: () => Scene;
  /** For the parts of nodes. */
  readonly world: PhysicsWorld<Node2D>;
  readonly #errors: ScriptErrors;

  /** Nodes that have the hook or a body, parents first. Made again when the tree has changed. */
  #updated: NodeState[] = [];
  #fixedUpdated: NodeState[] = [];
  #stepped: NodeState[] = [];
  #ticked: NodeState[] = [];
  #withBody: NodeState[] = [];
  #cameras: NodeState[] = [];
  #lit: NodeState[] = [];
  #touchable: NodeState[] = [];
  #meshes: NodeState[] = [];
  #agents: NodeState[] = [];
  #hasInterface = false;
  #hasParallax = false;
  #camera: NodeState | null = null;
  #listed = false;

  readonly #leaving: NodeState[] = [];
  #phase: 'open' | 'closing' | 'closed' = 'open';

  /** `scene` is a function because the scene needs the tree first. */
  constructor(scene: () => Scene, world: PhysicsWorld<Node2D>, errors: ScriptErrors) {
    this.#scene = scene;
    this.world = world;
    this.#errors = errors;
    stateOf(this.root).tree = this;
  }

  get scene(): Scene {
    return this.#scene();
  }

  /** The nodes with a camera. */
  get cameras(): readonly NodeState[] {
    this.#makeLists();
    return this.#cameras;
  }

  /** The nodes that can be seen and make light or shadows. */
  get lit(): readonly NodeState[] {
    this.#makeLists();
    return this.#lit.filter(isVisible);
  }

  /** The nodes that can be seen and react to the pointer. Of two at the same z, the later one is on top. */
  get touchable(): readonly NodeState[] {
    this.#makeLists();
    return this.#touchable.filter(isVisible);
  }

  /** The nodes with a navigation mesh. */
  get meshes(): readonly NodeState[] {
    this.#makeLists();
    return this.#meshes;
  }

  /** The nodes that find their way. */
  get agents(): readonly NodeState[] {
    this.#makeLists();
    return this.#agents;
  }

  /** Whether there are elements of the user interface. */
  get hasInterface(): boolean {
    this.#makeLists();
    return this.#hasInterface;
  }

  /** Whether there are nodes that each camera sees at another place. */
  get hasParallax(): boolean {
    this.#makeLists();
    return this.#hasParallax;
  }

  /** The node whose camera makes the picture: the chosen one, or else the first. */
  get camera(): NodeState | null {
    const chosen = this.#camera;
    if (chosen !== null && !chosen.destroyed && chosen.tree === this && isForScreen(chosen)) return chosen;
    return this.cameras.find(isForScreen) ?? null;
  }

  set camera(state: NodeState) {
    this.#camera = state;
  }

  /** Call when a node got another parent or other parts. */
  orderChanged(): void {
    this.#listed = false;
  }

  /**
   * Puts new nodes below `parent` and brings them to life: makes their bodies and calls their
   * `onReady`. If it throws, they are taken out again.
   */
  enter(parent: NodeState, states: readonly NodeState[]): void {
    this.prepare(parent, states);
    this.wake(states);
  }

  /** The first half of `enter`: everything that can fail, and nothing that scripts notice. */
  prepare(parent: NodeState, states: readonly NodeState[]): void {
    if (this.#phase === 'closed') throw new Error(`The scene "${this.scene.name}" has ended`);
    for (const state of states) {
      state.parent = parent;
      parent.children.push(state);
      refreshRunning(state);
    }
    this.orderChanged();
    const entering = states.flatMap((state) => listDown(state));
    for (const state of entering) state.tree = this;
    try {
      for (const state of entering) {
        this.#findCameraTarget(state);
        for (const part of state.hooks) part.link?.((name) => findNear(state, name));
        linkFields(state);
        this.createBody(state);
      }
      for (const state of entering) makeJoints(this.world, state);
    } catch (error) {
      for (const state of entering) {
        state.body?.destroy();
        state.body = null;
        state.tree = null;
      }
      states.forEach(detach);
      throw error;
    }
  }

  /** The second half: starts the parts and scripts of nodes that are new. */
  wake(states: readonly NodeState[]): void {
    if (this.#phase !== 'open') return;
    for (const state of states.flatMap((entered) => listDown(entered))) {
      if (state.destroyed || state.ready) continue;
      for (const part of state.hooks) part.enter?.();
    }
    for (const state of states.flatMap((entered) => listUp(entered))) {
      if (state.destroyed || state.ready) continue;
      state.ready = true;
      this.#errors.run(state, 'onReady');
    }
  }

  /** After the scripts of all nodes have new code. */
  reloaded(): void {
    this.orderChanged();
    for (const state of listUp(stateOf(this.root))) {
      if (state.ready && !state.destroyed && state.script !== null) this.#errors.run(state, 'onHotReload');
    }
  }

  /** Takes living nodes out without ending them, to put them into another scene with `adopt`. */
  release(states: readonly NodeState[]): void {
    for (const state of states) {
      for (const each of listDown(state)) refresh(each);
      detach(state);
    }
    this.orderChanged();
  }

  /** Puts nodes that were released from another scene at the top of this one. */
  adopt(states: readonly NodeState[]): void {
    const root = stateOf(this.root);
    for (const state of states) {
      state.parent = root;
      root.children.push(state);
      refreshRunning(state);
      for (const each of listDown(state)) {
        each.tree = this;
        if (each.body?.alive) this.world.adopt(each.body);
      }
    }
    this.orderChanged();
  }

  #findCameraTarget({ camera, origin }: NodeState): void {
    if (camera === null || camera.followName === null) return;
    camera.follow = this.root.find(camera.followName);
    if (camera.follow === null) {
      throw new FileError(`${origin}.camera.follow: there is no node "${camera.followName}" in the scene`, {
        place: Place.parse(String(origin)).key('camera').key('follow'),
        unknown: { kind: 'node', name: camera.followName, known: [] },
      });
    }
    camera.followName = null;
  }

  createBody(state: NodeState): void {
    if (state.bodyDef === null) return;
    const { tx: x, ty: y } = worldMatrix(state);
    const rotation = angleToWorld(parentMatrix(state), state.rotation);
    try {
      const body = this.world.createBody(state.bodyDef, state.node2D, { x, y, rotation });
      if (!state.isOn) body.enabled = false;
      this.#guardListeners(state, body);
      adoptBody(state, body);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new FileError(`${state.origin ?? `"${state.name}"`}.body: ${reason}`, { cause: error, ...(state.origin !== null && { place: Place.parse(state.origin).key('body') }) });
    }
  }

  /**
   * Makes listeners that scripts add to the body fail like hooks do. Physics calls them for all
   * contacts of a step in a row, so one that throws would take the others down with it.
   */
  #guardListeners(state: NodeState, body: Body<Node2D>): void {
    for (const event of ['onContact', 'onContactEnd', 'onHit'] as const) {
      const subscribe = body[event].bind(body) as Body<Node2D>['onHit'];
      body[event] = (listener: Parameters<Body<Node2D>['onHit']>[0]) => {
        const author = new Author();
        return subscribe((other, hit) => {
          if (!state.destroyed && !author.outdated) this.#errors.call(state, event, () => listener(other, hit));
        });
      };
    }
  }

  #makeLists(): void {
    if (this.#listed) return;
    this.#listed = true;
    this.#updated = [];
    this.#fixedUpdated = [];
    this.#stepped = [];
    this.#ticked = [];
    this.#withBody = [];
    this.#cameras = [];
    this.#lit = [];
    this.#touchable = [];
    this.#meshes = [];
    this.#agents = [];
    this.#hasInterface = false;
    this.#hasParallax = false;
    for (const state of listDown(stateOf(this.root))) {
      // Most nodes don't use these hooks, so they are not even called on them.
      if (state.node.onUpdate !== SceneNode.prototype.onUpdate) this.#updated.push(state);
      if (state.node.onFixedUpdate !== SceneNode.prototype.onFixedUpdate) {
        this.#fixedUpdated.push(state);
      }
      if (state.hooks.some(({ step }) => step !== undefined)) this.#stepped.push(state);
      if (state.hooks.some(({ tick }) => tick !== undefined)) this.#ticked.push(state);
      if (state.body !== null) this.#withBody.push(state);
      if (state.camera !== null) this.#cameras.push(state);
      if (state.light !== null || state.occluder !== null) this.#lit.push(state);
      if (state.pointer !== null) this.#touchable.push(state);
      if (state.navmesh !== null) this.#meshes.push(state);
      if (state.agent !== null) this.#agents.push(state);
      if (state.ui !== null) this.#hasInterface = true;
      if (state.parallax !== null) this.#hasParallax = true;
    }
  }

  /** Calls the hook on every node, parents first. Nodes that are added meanwhile wait a turn. */
  update(time: FrameTime): void {
    this.#makeLists();
    for (const state of this.#updated) {
      if (state.destroyed || !state.isOn || (time.paused && !state.isUnpaused)) continue;
      this.#errors.run(state, 'onUpdate', timeFor(state, time));
    }
    this.removeDestroyed();
    this.#makeLists();
    for (const state of this.#ticked) {
      const dt = timeFor(state, time);
      for (const part of state.hooks) if (!state.destroyed && dt > 0) part.tick?.(dt);
    }
    this.removeDestroyed();
  }

  fixedUpdate(dt: number): void {
    this.#makeLists();
    for (const state of this.#fixedUpdated) {
      if (!state.destroyed && state.isOn) this.#errors.run(state, 'onFixedUpdate', dt);
    }
    this.removeDestroyed();
    this.#makeLists();
    for (const state of this.#stepped) {
      if (!state.isOn) continue;
      for (const part of state.hooks) if (!state.destroyed) part.step?.(dt);
    }
    this.removeDestroyed();
  }

  /** Call after a physics step: takes nodes to their bodies, and carried bodies to their nodes. */
  syncBodies(): void {
    this.removeDestroyed();
    this.#makeLists();
    this.#withBody.forEach(syncBody);
  }

  /** Takes the node out when it is safe. It must be marked as destroyed. */
  removeLater(state: NodeState): void {
    this.#leaving.push(state);
  }

  removeDestroyed(): void {
    if (this.#leaving.length === 0) return;
    // Hooks and listeners that run here can destroy more nodes, which makes the list longer.
    for (const state of this.#leaving) this.#remove(state);
    this.#leaving.length = 0;
  }

  #remove(state: NodeState): void {
    const leaving = listUp(state);
    this.#endHooks(leaving);
    leaving.forEach(leaveBehind);
    detach(state);
    this.orderChanged();
    state.pool?.giveBack(state);
  }

  #endHooks(states: readonly NodeState[]): void {
    for (const state of states) {
      if (state.ready) {
        state.ready = false;
        this.#errors.run(state, 'onDestroy');
        for (const part of state.hooks) part.leave?.();
      }
      // What a constructor left behind ends too.
      this.#errors.call(state, 'onDestroy', () => state.endOwned());
    }
  }

  /** Ends the scene. All nodes get their `onDestroy`. Those that it adds never come to life. */
  close(): void {
    if (this.#phase !== 'open') return;
    this.removeDestroyed();
    this.#phase = 'closing';
    this.#endHooks(listUp(stateOf(this.root)));
    this.#phase = 'closed';
    const all = listUp(stateOf(this.root));
    // The root stays, so that adding to it says that the scene has ended.
    for (const state of all) state.destroyed = state.node !== this.root;
    all.forEach(leaveBehind);
  }
}
