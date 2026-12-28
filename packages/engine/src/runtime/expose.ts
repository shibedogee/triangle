import type { Node2D } from './node.ts';

// Browsers don't have decorators yet, so the bundler turns them into plain code, and that code
// stores decorator metadata under this symbol. Some tools leave the metadata out if the symbol
// doesn't exist. The name is the one that esbuild and Oxc fall back to by themselves.
const metadataKey: symbol = (() => {
  const symbols = Symbol as { metadata?: symbol };
  symbols.metadata ??= Symbol.for('Symbol.metadata');
  return symbols.metadata;
})();

/** The fields that each class exposes itself, by the metadata object of the class. */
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
  const collect = (metadata: object | null | undefined): void => {
    if (metadata === null || metadata === undefined) return;
    // The metadata of a class has that of the class it extends as its prototype.
    collect(Object.getPrototypeOf(metadata) as object | null);
    for (const name of ownFields.get(metadata) ?? []) names.add(name);
  };
  collect((script as unknown as Record<symbol, object | undefined>)[metadataKey]);
  return [...names];
}
