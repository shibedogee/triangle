import type { SceneNode } from './node.ts';

// Browsers don't have decorators yet, so the bundler turns them into plain code, and that code
// stores decorator metadata under this symbol. Some tools leave the metadata out if the symbol
// doesn't exist. The name is the one that esbuild and Oxc fall back to by themselves.
const metadataKey: symbol = (() => {
  const symbols = Symbol as { metadata?: symbol };
  symbols.metadata ??= Symbol.for('Symbol.metadata');
  return symbols.metadata;
})();

/** How the inspector shows a field, and what it allows. */
export interface ExposeOptions {
  /** Shown instead of the field's name. */
  readonly label?: string;
  /** The editor takes a comment above the field if this is missing. */
  readonly tooltip?: string;
  /** Fields with the same group are shown together under this heading. */
  readonly group?: string;
  /** Shown after the number, such as `m/s`. */
  readonly unit?: string;
  readonly min?: number;
  /** With `min` it makes the field a slider. */
  readonly max?: number;
  readonly step?: number;
  /** Offers only these values. */
  readonly choices?: readonly (string | number)[];
  /** What the field holds, where its first value doesn't show it. */
  readonly type?:
    | 'node' | 'prefab' | 'scene' | 'texture' | 'sound' | 'font' | 'animation' | 'shader'
    | 'color' | 'angle' | 'point' | 'multiline';
}

/**
 * What `static exposed` of a script holds: the names of fields, or an object with a key for each
 * field and settings for the inspector as its value.
 *
 *     static exposed = ['speed'];
 */
export type Exposed = readonly string[] | Readonly<Record<string, object>>;

/** What the engine knows about a field. */
export interface FieldOptions extends ExposeOptions {
  /** A field for a node gets its name. Scripts in Dart say so by the type of the field. In others, the first value is a text. */
  readonly byName?: boolean;
}

/** The fields that each class exposes with `@expose`, by the metadata object of the class. */
const ownFields = new WeakMap<object, Map<string, ExposeOptions>>();

type ExposeField = <This, Value>(
  value: undefined,
  context: ClassFieldDecoratorContext<This, Value>,
) => void;

function exposeField(context: ClassFieldDecoratorContext, options: ExposeOptions): void {
  const { kind, name } = context;
  if (kind !== 'field' || context.static || context.private || typeof name === 'symbol') {
    throw new TypeError(
      `@expose works on fields such as "speed = 5". "${String(name)}" is ` +
        `${context.private ? 'a # private field' : context.static ? 'static' : `a ${kind}`}`,
    );
  }
  const fields = ownFields.get(context.metadata);
  if (fields === undefined) ownFields.set(context.metadata, new Map([[name, options]]));
  else fields.set(name, options);
}

/**
 * Lets the scene file set a field of a script, and the inspector show it:
 *
 *     @expose speed = 6.9;
 *     @expose({ min: 0, max: 30, unit: 'N s' }) jumpForce = 15;
 */
export const expose = ((first: ExposeOptions | undefined, context?: ClassFieldDecoratorContext) => {
  if (context !== undefined) return exposeField(context, {});
  const options = first ?? {};
  return (_value: undefined, field: ClassFieldDecoratorContext) => exposeField(field, options);
}) as ExposeField & ((options: ExposeOptions) => ExposeField);

/**
 * The fields that a script class exposes with their options, in the order they are written, with
 * those of the classes it extends first. `new Script()[name]` gives the initial value of one.
 */
export function exposedOptions(script: typeof SceneNode | (new () => SceneNode)): ReadonlyMap<string, FieldOptions> {
  const fields = new Map<string, FieldOptions>();
  const collect = (script: typeof SceneNode | null): void => {
    if (script === null) return;
    collect(Object.getPrototypeOf(script) as typeof SceneNode | null);
    // Both are also inherited, so what a class doesn't have itself is skipped.
    if (Object.hasOwn(script, metadataKey)) {
      const metadata = (script as unknown as Record<symbol, object>)[metadataKey]!;
      for (const [name, options] of ownFields.get(metadata) ?? []) fields.set(name, options);
    }
    if (Object.hasOwn(script, 'exposed')) {
      for (const [name, options] of listed(script)) fields.set(name, options);
    }
  };
  collect(script as typeof SceneNode);
  return fields;
}

/** The names of the fields that a script class exposes. */
export function exposedFields(script: typeof SceneNode | (new () => SceneNode)): readonly string[] {
  return [...exposedOptions(script).keys()];
}

function listed({ name, exposed = [] }: typeof SceneNode): (readonly [string, ExposeOptions])[] {
  if (Array.isArray(exposed)) {
    if (exposed.every((field) => typeof field === 'string')) return exposed.map((field) => [field, {}]);
  } else if (typeof exposed === 'object' && exposed !== null) {
    return Object.entries(exposed as Record<string, ExposeOptions>);
  }
  throw new TypeError(
    `"static exposed" of ${name} must be a list of field names, or an object with them as keys`,
  );
}
