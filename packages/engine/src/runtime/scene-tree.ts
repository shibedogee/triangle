import type { Body, ContactListener, PhysicsWorld } from '../physics/types.ts';
import { angleToWorld } from './affine.ts';
import { FileError } from './files/check.ts';
import { detach, Node2D, stateOf } from './node.ts';
import type { NodeState } from './node-state.ts';
import type { Scene } from './scene.ts';
import type { ScriptErrors } from './script-errors.ts';
import { adoptBody, parentMatrix, refresh, syncBody, worldMatrix } from './transform.ts';

/** The node and all nodes below it, parents first. */
function listDown(state: NodeState, list: NodeState[] = []): NodeState[] {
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
  readonly #world: PhysicsWorld<Node2D>;
  readonly #errors: ScriptErrors;

  /** Nodes that have the hook or a body, parents first. Made again when the tree has changed. */
  #updated: NodeState[] = [];
  #fixedUpdated: NodeState[] = [];
  #withBody: NodeState[] = [];
  #camera: NodeState | null = null;
  #listed = false;

  readonly #leaving: NodeState[] = [];
  #phase: 'open' | 'closing' | 'closed' = 'open';

  /** `scene` is a function because the scene needs the tree first. */
  constructor(scene: () => Scene, world: PhysicsWorld<Node2D>, errors: ScriptErrors) {
    this.#scene = scene;
    this.#world = world;
    this.#errors = errors;
    stateOf(this.root).tree = this;
  }

  get scene(): Scene {
    return this.#scene();
  }

  /** The node with the first camera, if there is one. */
  get camera(): NodeState | null {
    this.#makeLists();
    return this.#camera;
  }

  /** Call when a node got another parent. */
  orderChanged(): void {
    this.#listed = false;
  }

  /**
   * Puts new nodes below `parent` and brings them to life: makes their bodies and calls their
   * `onReady`. If it throws, they are taken out again.
   */
  enter(parent: NodeState, states: readonly NodeState[]): void {
    if (this.#phase === 'closed') throw new Error(`The scene "${this.scene.name}" has ended`);
    for (const state of states) {
      state.parent = parent;
      parent.children.push(state);
    }
    this.orderChanged();
    const entering = states.flatMap((state) => listDown(state));
    for (const state of entering) state.tree = this;
    try {
      for (const state of entering) {
        this.#findCameraTarget(state);
        this.#createBody(state);
      }
    } catch (error) {
      for (const state of entering) {
        state.body?.destroy();
        state.body = null;
        state.tree = null;
      }
      states.forEach(detach);
      throw error;
    }
    if (this.#phase !== 'open') return;
    for (const state of states.flatMap((entered) => listUp(entered))) {
      if (state.destroyed || state.ready) continue;
      state.ready = true;
      this.#errors.run(state, 'onReady');
    }
  }

  #findCameraTarget(state: NodeState): void {
    if (state.cameraFollow === null || state.camera === null) return;
    state.camera.follow = this.root.find(state.cameraFollow);
    if (state.camera.follow === null) {
      throw new FileError(
        `${state.origin}.camera.follow: there is no node "${state.cameraFollow}" in the scene`,
      );
    }
    state.cameraFollow = null;
  }

  #createBody(state: NodeState): void {
    if (state.bodyDef === null) return;
    const { tx: x, ty: y } = worldMatrix(state);
    const rotation = angleToWorld(parentMatrix(state), state.rotation);
    try {
      const body = this.#world.createBody(state.bodyDef, state.node, { x, y, rotation });
      this.#guardListeners(state, body);
      adoptBody(state, body);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new FileError(`${state.origin}.body: ${reason}`, { cause: error });
    }
  }

  /**
   * Makes listeners that scripts add to the body fail like hooks do. Physics calls them for all
   * contacts of a step in a row, so one that throws would take the others down with it.
   */
  #guardListeners(state: NodeState, body: Body<Node2D>): void {
    for (const event of ['onContact', 'onContactEnd'] as const) {
      const subscribe = body[event].bind(body);
      body[event] = (listener: ContactListener<Node2D>) =>
        subscribe((other, contact) => {
          if (state.destroyed) return;
          try {
            listener(other, contact);
          } catch (error) {
            this.#errors.add(state, event, error);
          }
        });
    }
  }

  #makeLists(): void {
    if (this.#listed) return;
    this.#listed = true;
    this.#updated = [];
    this.#fixedUpdated = [];
    this.#withBody = [];
    this.#camera = null;
    for (const state of listDown(stateOf(this.root))) {
      // Most nodes don't use these hooks, so they are not even called on them.
      if (state.node.onUpdate !== Node2D.prototype.onUpdate) this.#updated.push(state);
      if (state.node.onFixedUpdate !== Node2D.prototype.onFixedUpdate) {
        this.#fixedUpdated.push(state);
      }
      if (state.body !== null) this.#withBody.push(state);
      if (state.camera !== null) this.#camera ??= state;
    }
  }

  /** Calls the hook on every node, parents first. Nodes that are added meanwhile wait a turn. */
  update(dt: number): void {
    this.#makeLists();
    for (const state of this.#updated) {
      if (!state.destroyed) this.#errors.run(state, 'onUpdate', dt);
    }
    this.removeDestroyed();
  }

  fixedUpdate(dt: number): void {
    this.#makeLists();
    for (const state of this.#fixedUpdated) {
      if (!state.destroyed) this.#errors.run(state, 'onFixedUpdate', dt);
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
  }

  #endHooks(states: readonly NodeState[]): void {
    for (const state of states) {
      if (!state.ready) continue;
      state.ready = false;
      this.#errors.run(state, 'onDestroy');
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
