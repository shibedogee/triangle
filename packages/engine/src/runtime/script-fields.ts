/** What the engine does about the fields that scripts have in their class bodies. */
import { Position, Scale } from './live-point.ts';
import type { Node2D } from './node.ts';

/** Copies lists and the like. Everything else, such as another node, stays the same thing. */
function copy(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return value.map(copy);
  if (value instanceof Set) return new Set([...value].map(copy));
  if (value instanceof Map) return new Map([...value].map(([key, each]) => [key, copy(each)]));
  const parent: unknown = Object.getPrototypeOf(value);
  if (parent !== Object.prototype && parent !== null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, copy(each)]));
}

/** The names of the fields that all nodes of a class would share. */
const sharedNames = new WeakMap<object, readonly string[]>();

/**
 * CoffeeScript keeps `items: []` in the class, so all nodes with the script would have the same
 * list. This gives each node its own one, as JavaScript and TypeScript do.
 */
export function copySharedFields(node: object): void {
  const parent = Object.getPrototypeOf(node) as Readonly<Record<string, unknown>>;
  let names = sharedNames.get(parent);
  if (names === undefined) {
    names = [];
    // Methods can't be seen this way.
    for (const name in parent) if (copy(parent[name]) !== parent[name]) (names as string[]).push(name);
    sharedNames.set(parent, names);
  }
  for (const name of names) (node as Record<string, unknown>)[name] = copy(parent[name]);
}

/**
 * A field such as `visible = false` hides the property of the same name that every node has, and
 * the engine would never see it. This sets the property instead. `Base` is `Node2D`.
 */
export function takeFields(node: Node2D, Base: typeof Node2D): void {
  if (Object.getPrototypeOf(node) === Base.prototype) return;
  const fields = node as unknown as Record<string, unknown>;
  for (const name of Object.keys(node)) {
    const value = fields[name];
    if (name === 'position' || name === 'scale') {
      if (value instanceof Position || value instanceof Scale) continue;
      throw new TypeError(
        `"${name}" can't be a field of a script. Set it in the scene, or in onReady with this.${name}.set(x, y)`,
      );
    }
    const property = Object.getOwnPropertyDescriptor(Base.prototype, name);
    // A hook can also be a field that holds a function.
    if (property === undefined || (name.startsWith('on') && typeof value === 'function')) continue;
    if (property.set === undefined) {
      throw new TypeError(`"${name}" can't be a field of a script, because every node has it already`);
    }
    delete fields[name];
    fields[name] = value;
  }
}
