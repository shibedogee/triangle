import { buildNode, placeNode, setField } from './build-node.ts';
import { exposedFields, exposedOptions } from './expose.ts';
import type { Place } from './files/check.ts';
import type { NodeDef } from './files/scene-file.ts';
import { Node2D, type SceneNode, stateOf } from './node.ts';
import type { NodeState } from './node-state.ts';
import { activeNode, current } from './running.ts';
import { describe, type NodeSource, type Scene, type SpawnOptions } from './scene.ts';
import { listDown } from './scene-tree.ts';

export interface NodePoolOptions {
  /** How many to make at once, before they are needed. Default 0. */
  readonly size?: number;
  /** The most that exist at a time. Default no limit. */
  readonly max?: number;
}

/** A node that waits, with what it needs to start as if it were new. */
interface Rested {
  readonly state: NodeState;
  /** It and the nodes below it. If scripts changed them, the node isn't used again. */
  readonly all: readonly NodeState[];
  /** The first values of the fields that each script exposes. */
  readonly fields: readonly Readonly<Record<string, unknown>>[];
  /** The nodes that the description names for some of them. */
  readonly links: readonly NodeState['links'][];
}

/**
 * Uses the same nodes again instead of making new ones, for things that come and go quickly, such
 * as bullets. `destroy()` on such a node gives it back to the pool.
 *
 * Scripts don't have to know: `onReady` runs each time a node is taken and `onDestroy` each time
 * it is given back. Exposed fields start with their first values again. Other fields keep what
 * they had, so set those in `onReady`.
 */
export class NodePool<T extends SceneNode = Node2D> {
  readonly #scene: Scene;
  readonly #def: NodeDef;
  readonly #at: Place;
  readonly #max: number;
  readonly #free: Rested[] = [];
  readonly #known = new Map<NodeState, Rested>();
  #used = 0;

  /** Makes a pool for the present scene. It ends with the scene. */
  constructor(what: NodeSource, { size = 0, max = Infinity }: NodePoolOptions = {}) {
    const { scenes, debug } = current('NodePool');
    if (typeof what === 'string') debug.made(scenes.context.assets.resolve(what));
    this.#scene = activeNode()?.tree?.scene ?? scenes.current;
    this.#max = max;
    ({ at: this.#at, def: this.#def } = describe(what, {}, scenes.context));
    for (let i = 0; i < Math.min(size, max); i++) this.#free.push(this.#make());
  }

  /** How many are in use. */
  get used(): number {
    return this.#used;
  }

  /** How many are waiting. */
  get free(): number {
    return this.#free.length;
  }

  #make(): Rested {
    const state = stateOf(buildNode(this.#def, this.#at, current('NodePool').scenes.context));
    state.pool = this;
    const all = listDown(state);
    const fields = all.map(({ node }) => {
      const values = node as unknown as Record<string, unknown>;
      const names = exposedFields(node.constructor as typeof SceneNode);
      return Object.fromEntries(names.map((name) => [name, copy(values[name])]));
    });
    const rested = { state, all, fields, links: all.map(({ links }) => links && new Map(links)) };
    this.#known.set(state, rested);
    return rested;
  }

  /** A node from the pool, or null if `max` of them are in use. */
  take(options: SpawnOptions = {}): T | null {
    if (this.#used >= this.#max) return null;
    const { context } = current('NodePool').scenes;
    const rested = this.#free.pop() ?? this.#make();
    const { state, all, fields, links } = rested;
    all.forEach((each, index) => {
      for (const [name, value] of Object.entries(fields[index]!)) {
        (each.node as unknown as Record<string, unknown>)[name] = copy(value);
      }
      const own = links[index]!;
      each.links = own && new Map(own);
    });
    const { def } = describe(this.#def, options, context);
    if (def.position === undefined && state.node instanceof Node2D) state.node.position.set(0, 0);
    placeNode(state, { rotation: 0, z: 0, visible: true, opacity: 1, drawsAsOne: false, ...def }, this.#at, context);
    state.name = def.name;
    const exposed = exposedOptions(state.node.constructor as typeof SceneNode);
    for (const [name, value] of Object.entries(options.props ?? {})) {
      setField(state.node, name, value, exposed.get(name) ?? {}, this.#at.key('script').key('props').key(name));
    }
    this.#used += 1;
    const { parent = this.#scene.root } = options;
    return parent.add(state.node) as SceneNode as T;
  }

  /** The scene calls this once the node has left it. */
  giveBack(state: NodeState): void {
    this.#used -= 1;
    const rested = this.#known.get(state);
    const all = listDown(state);
    const isWhole = rested?.all.length === all.length && all.every((each, i) => each === rested.all[i]);
    if (rested === undefined || !isWhole || this.#free.length >= this.#max) {
      this.#known.delete(state);
      return;
    }
    for (const each of all) {
      each.destroyed = false;
      each.tree = null;
      each.body = null;
    }
    this.#free.push(rested);
  }
}

/** Nodes are kept as they are, and lists and objects copied. */
function copy(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || Array.isArray(value) ? structuredClone(value) : value;
}
