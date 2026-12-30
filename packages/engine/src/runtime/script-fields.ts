/** What the engine does about the fields that scripts have in their class bodies. */
import { Position, Scale } from './live-point.ts';
import type { SceneNode } from './node.ts';

/** Copies lists and the like. Everything else, such as another node, stays the same thing. */
export function copy(value: unknown): unknown {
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

/** The property that the engine has under this name, if any. `Base` is one of its classes, such as `Node2D`. */
function propertyOf(Base: typeof SceneNode, name: string): PropertyDescriptor | undefined {
  for (let each: object | null = Base.prototype; each !== null && each !== Object.prototype; each = Object.getPrototypeOf(each) as object | null) {
    const property = Object.getOwnPropertyDescriptor(each, name);
    if (property !== undefined) return property;
  }
  return undefined;
}

/** What CoffeeScript has put into a class, where it would hide the engine's properties. */
const lifted = new WeakMap<object, readonly (readonly [name: string, value: unknown])[]>();

/** Takes `visible: false` out of a class, to set it on each node instead. */
function lift(prototype: object, Base: typeof SceneNode): readonly (readonly [name: string, value: unknown])[] {
  let fields = lifted.get(prototype);
  if (fields === undefined) {
    fields = Object.entries(Object.getOwnPropertyDescriptors(prototype)).flatMap(([name, { value, get }]) =>
      get === undefined && typeof value !== 'function' && (name === 'position' || name === 'scale' || propertyOf(Base, name) !== undefined)
        ? [[name, value as unknown] as const]
        : [],
    );
    for (const [name] of fields) delete (prototype as Record<string, unknown>)[name];
    lifted.set(prototype, fields);
  }
  return fields;
}

/**
 * A field such as `visible = false` hides the property of the same name that every node has, and
 * the engine would never see it. This sets the property instead. `Base` is the class of the engine
 * that the script extends.
 */
export function takeFields(node: SceneNode, Base: typeof SceneNode): void {
  const fields = node as unknown as Record<string, unknown>;
  const classes: object[] = [];
  for (let each = Object.getPrototypeOf(node) as object; each !== Base.prototype; each = Object.getPrototypeOf(each) as object) {
    classes.unshift(each);
  }
  if (classes.length === 0) return;
  for (const each of classes) for (const [name, value] of lift(each, Base)) take(fields, Base, name, value);
  for (const name of Object.keys(node)) {
    const value = fields[name];
    if (!(value instanceof Position || value instanceof Scale)) take(fields, Base, name, value);
  }
}

function take(fields: Record<string, unknown>, Base: typeof SceneNode, name: string, value: unknown): void {
  if (name === 'position' || name === 'scale') {
    throw new TypeError(
      `"${name}" can't be a field of a script. Set it in the scene, or in onReady with this.${name}.set(x, y)`,
    );
  }
  const property = propertyOf(Base, name);
  // A hook can also be a field that holds a function.
  if (property === undefined || (name.startsWith('on') && typeof value === 'function')) return;
  if (property.set === undefined) {
    throw new TypeError(`"${name}" can't be a field of a script, because every node has it already`);
  }
  delete fields[name];
  fields[name] = value;
}
