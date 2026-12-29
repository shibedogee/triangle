/**
 * The engine's side of scripts in Dart. A class in Dart can't be one of JavaScript, so each has two objects: the node,
 * of a class that `define` makes, and the Dart object, which holds the script's fields. They know each other. The other
 * side is in `packages/incline/dart/lib/src/bridge.dart`.
 *
 * This function is put into the built scripts as text, so it uses nothing from outside of it.
 */

/** A Dart object, which JavaScript can only pass on. */
type Reference = object;
type Node = Record<string, unknown>;
type Class = { new (...values: unknown[]): Node; readonly prototype: Node; readonly name: string };

interface Table {
  readonly make?: (node: Node) => void;
  readonly extend?: (node: Node) => Own;
  readonly get: Readonly<Record<string, (it: Reference) => unknown>>;
  readonly set: Readonly<Record<string, (it: Reference, value: unknown) => void>>;
  readonly call: Readonly<Record<string, (it: Reference, values: readonly unknown[]) => unknown>>;
}
interface Own {
  readonly get: Readonly<Record<string, () => unknown>>;
  readonly set: Readonly<Record<string, (value: unknown) => void>>;
  readonly call: Readonly<Record<string, (values: readonly unknown[]) => unknown>>;
}

/** What the build knows about a class. */
export interface DartDefinition {
  readonly key: string;
  readonly name: string;
  readonly base: unknown;
  readonly exposed: Readonly<Record<string, object>>;
  /** Fields that each node has for itself. */
  readonly fields: readonly string[];
  /** Getters, setters, and fields that nothing else may read before the script does. */
  readonly accessors: readonly string[];
  readonly methods: readonly string[];
}

export interface DartHost {
  readonly modules: Record<string, object>;
  define(definition: DartDefinition): unknown;
}

export function dartRuntime(incline: Readonly<Record<string, unknown>>): DartHost {
  const { SceneNode, Signal } = incline as Record<string, Class>;
  const tables = new Map<string, Table>();
  const classes = new Map<string, Class>();
  /** The classes that `define` has made, with the class that each extends. */
  const ours = new Map<unknown, { readonly key: string; readonly Base: Class }>();
  const objects = new WeakMap<object, Reference>();
  /** What the Dart class does itself, where a class of another language extends it. */
  const owns = new WeakMap<object, Own>();
  const known = new Map<unknown, string>();
  let waiting: { readonly key: string; readonly type: () => unknown }[] = [];
  let adopting: { readonly Script: Class; readonly object: Reference } | null = null;
  const modules: Record<string, object> = {};

  class DartObject {
    readonly object: Reference;
    readonly text: string;
    constructor(object: Reference, text: string) {
      this.object = object;
      this.text = text;
    }
    toString(): string { return this.text; }
  }

  const parentOf = (value: object): object | null => Object.getPrototypeOf(value) as object | null;
  const tableOf = (key: string): Table => {
    const table = tables.get(key);
    if (table === undefined) throw new Error(`The script ${key.replace('#', ' with the class ')} isn't in the program that was made of the scripts in Dart`);
    return table;
  };

  const read = (node: Node, table: Table, name: string): unknown => {
    const own = owns.get(node)?.get[name];
    return own === undefined ? table.get[name]!(objects.get(node)!) : own();
  };
  const write = (node: Node, table: Table, name: string, value: unknown): void => {
    const own = owns.get(node)?.set[name];
    if (own === undefined) table.set[name]!(objects.get(node)!, value);
    else own(value);
  };

  /** Makes the Dart object of a node, or takes the one that has asked for the node. */
  function attach(node: Node, target: Class): void {
    if (adopting?.Script === target) {
      objects.set(node, adopting.object);
      adopting = null;
      return;
    }
    let Script: unknown = target;
    while (!ours.has(Script)) Script = parentOf(Script as object);
    const { key } = ours.get(Script)!;
    const { make, extend } = tableOf(key);
    if (Script !== target && extend !== undefined) owns.set(node, extend(node));
    else if (make !== undefined) make(node);
    else throw new TypeError(`${(Script as Class).name} can't be made by itself, because it is abstract or its constructor needs something`);
  }

  function look(): void {
    waiting = waiting.filter(({ key, type }) => {
      const found = type();
      if (found === undefined || found === null) return true;
      known.set(found, key);
      return false;
    });
  }
  function classOf(key: string): unknown {
    const Script = classes.get(key);
    if (Script !== undefined) return Script;
    look();
    for (const [type, each] of known) if (each === key) return type;
    return undefined;
  }
  /** If the Dart classes have it too, it is asked for with `super`, and otherwise it is the node's own. */
  function inheritedValue(node: Node, name: string): unknown {
    let Base: Class | null = null;
    let isOurs = false;
    for (let each: unknown = node.constructor; each !== null; each = parentOf(each as object)) {
      const mine = ours.get(each);
      if (mine === undefined) continue;
      isOurs ||= Object.hasOwn((each as Class).prototype, name);
      ({ Base } = mine);
    }
    return isOurs ? Reflect.get(Base!.prototype, name, node) : node[name];
  }

  return {
    modules,

    define({ key, name, base, exposed, fields, accessors, methods }) {
      const Base = base as Class;
      if (typeof Base !== 'function') throw new TypeError(`${name} extends a class that isn't there yet. Two scripts import each other`);
      const isFirst = !ours.has(Base);
      const { [name]: Script } = {
        [name]: class extends Base {
          constructor(...values: unknown[]) {
            super(...values);
            if (isFirst) attach(this, new.target as unknown as Class);
            const table = tableOf(key);
            for (const field of fields) {
              // CoffeeScript keeps the fields of a class in the class.
              const first = new.target.prototype[field];
              Object.defineProperty(this, field, {
                get: () => read(this, table, field), set: (value: unknown) => write(this, table, field, value), enumerable: true, configurable: true,
              });
              if (first !== undefined) this[field] = first;
            }
          }
        },
      } as Record<string, Class>;
      const own = Script!.prototype;
      for (const each of [...fields, ...accessors]) {
        Object.defineProperty(own, each, {
          get(this: Node) {
            if (!objects.has(this)) return undefined;
            const table = tableOf(key);
            return table.get[each] === undefined ? Reflect.get(parentOf(own)!, each, this) : read(this, table, each);
          },
          set(this: Node, value: unknown) {
            if (!objects.has(this)) Object.defineProperty(this, each, { value, writable: true, enumerable: true, configurable: true });
            else if (tableOf(key).set[each] !== undefined) write(this, tableOf(key), each, value);
            else if (!Reflect.set(parentOf(own)!, each, value, this)) throw new TypeError(`"${each}" of ${name} is final, so it can't be changed`);
          },
          configurable: true,
        });
      }
      for (const each of methods) {
        Object.defineProperty(own, each, {
          value(this: Node, ...values: unknown[]) {
            const table = tableOf(key);
            const mine = owns.get(this)?.call[each];
            return mine === undefined ? table.call[each]!(objects.get(this)!, values) : mine(values);
          },
          writable: true, configurable: true,
        });
      }
      Object.defineProperty(Script, 'exposed', { value: exposed, writable: true, configurable: true });
      ours.set(Script, { key, Base });
      classes.set(key, Script!);
      return Script;
    },

    // For the program in Dart.
    ...{
      incline,
      script(key: string, table: Table): void { tables.set(key, table); },
      known(key: string, type: (() => unknown) | null): void {
        if (type === null || type === undefined) known.set(incline[key], key);
        else waiting.push({ key, type });
      },
      make(key: string, object: Reference, name: string | null): Node {
        const Script = classOf(key) as Class | undefined;
        if (Script === undefined) throw new Error(`The script ${key.replace('#', ' with the class ')} isn't loaded`);
        if (ours.has(Script)) adopting = { Script, object };
        return name === null || name === undefined ? new Script() : new Script(name);
      },
      hold(node: Node, object: Reference): void { objects.set(node, object); },
      objectOf(node: Node): Reference | undefined { return objects.get(node); },
      classOf,
      inheritedValue,
      kindOf(node: Node): string {
        look();
        for (let each: unknown = node.constructor; each !== null; each = parentOf(each as object)) {
          const key = known.get(each);
          if (key !== undefined) return key;
        }
        return 'Node2D';
      },
      inherited(node: Node, name: string, values: unknown[]): unknown {
        const method = inheritedValue(node, name);
        if (typeof method !== 'function') throw new TypeError(`${node.constructor.name} has no ${name}()`);
        return method.apply(node, values);
      },
      isNode: (value: unknown): boolean => value instanceof SceneNode!,
      isSignal: (value: unknown): boolean => value instanceof Signal!,
      isPlain(value: unknown): boolean {
        if (typeof value !== 'object' || value === null) return false;
        const parent = parentOf(value);
        return parent === null || parent === Object.prototype || parentOf(parent) === null;
      },
      box: (object: Reference, text: string): unknown => new DartObject(object, text),
      boxed: (value: unknown): Reference | undefined => (value instanceof DartObject ? value.object : undefined),
    },
  };
}
