import type { Node2D } from './node.ts';

// Browsers don't have decorators yet, so the bundler turns them into plain code, and that code
// stores decorator metadata under this symbol. Some tools leave the metadata out if the symbol
// doesn't exist. The name is the one that esbuild and Oxc fall back to by themselves.
const metadataKey: symbol = (() => {
  const symbols = Symbol as { metadata?: symbol };
  symbols.metadata ??= Symbol.for('Symbol.metadata');
  return symbols.metadata;
})();

/**
 * What `static exposed` of a script holds: the names of fields, or an object with a key for each
 * field and settings for the inspector as its value.
 *
 *     static exposed = ['speed'];
 */
export type Exposed = readonly string[] | Readonly<Record<string, object>>;

/** The fields that each class exposes with `@expose`, by the metadata object of the class. */
const ownFields = new WeakMap<object, string[]>();

/**
 * Lets the scene file set a field of a script, and the inspector show it:
 *
 *     @expose speed = 6.9;
 */
export function expose<This extends Node2D, Value>(
  _value: undefined,
  context: ClassFieldDecoratorContext<This, Value>,
): void {
  const { kind, name } = context;
  if (kind !== 'field' || context.static || context.private || typeof name === 'symbol') {
    throw new TypeError(
      `@expose works on fields such as "speed = 5". "${String(name)}" is ` +
        `${context.private ? 'a # private field' : context.static ? 'static' : `a ${kind}`}`,
    );
  }
  const fields = ownFields.get(context.metadata);
  if (fields === undefined) ownFields.set(context.metadata, [name]);
  else fields.push(name);
}

/**
 * The names of the fields that a script class exposes, in the order they are written, with those
 * of the classes it extends first. `new Script()[name]` gives the initial value of one.
 */
export function exposedFields(script: typeof Node2D): readonly string[] {
  const names = new Set<string>();
  const collect = (script: typeof Node2D | null): void => {
    if (script === null) return;
    collect(Object.getPrototypeOf(script) as typeof Node2D | null);
    // Both are also inherited, so what a class doesn't have itself is skipped.
    if (Object.hasOwn(script, metadataKey)) {
      const metadata = (script as unknown as Record<symbol, object>)[metadataKey]!;
      for (const name of ownFields.get(metadata) ?? []) names.add(name);
    }
    if (Object.hasOwn(script, 'exposed')) {
      for (const name of listed(script)) names.add(name);
    }
  };
  collect(script);
  return [...names];
}

function listed({ name, exposed = [] }: typeof Node2D): readonly string[] {
  const names: unknown = Array.isArray(exposed) ? exposed : Object.keys(Object(exposed));
  if ((names as unknown[]).every((field) => typeof field === 'string') && typeof exposed === 'object') {
    return names as readonly string[];
  }
  throw new TypeError(
    `"static exposed" of ${name} must be a list of field names, or an object with them as keys`,
  );
}
