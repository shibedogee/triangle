/** Makes one program out of the scripts in Dart, and for each of them the module that the other languages import. */
import { joinPath, relativePath } from '../paths.ts';
import { type DartClass, type DartEnum, type DartField, type DartScript, readDart } from './read.ts';
import type { DartDefinition } from './runtime.ts';

/** What the build has to know of Incline for Dart, which it reads in `incline.dart`. */
export interface DartLibrary {
  /** The classes of nodes, with everything that they have. */
  readonly nodes: ReadonlyMap<string, ReadonlySet<string>>;
  readonly enums: ReadonlySet<string>;
  /** All types that the engine's own objects can have in Dart. */
  readonly types: ReadonlySet<string>;
  /** Everything that scripts can use without an import. */
  readonly names: ReadonlySet<string>;
}

/** A script in another language, as scripts in Dart see it. */
export interface ForeignScript {
  /** It in Dart. */
  readonly code: string;
  readonly classes: readonly ForeignClass[];
}
export interface ForeignClass {
  readonly name: string;
  /** What it is exported as. */
  readonly exported: string;
  /** The class of the engine that it extends in the end, such as `Node2D`, or null if it isn't a node. */
  readonly engine: string | null;
  /** Whether a script in Dart is among the classes that it extends. */
  readonly isFromDart: boolean;
}

export interface DartProblem { readonly path: string; readonly at: number; readonly message: string }

export interface DartProgram {
  /** Everything that the compiler has to read besides Incline, by path. */
  readonly files: ReadonlyMap<string, string>;
  readonly main: string;
  /** The module for each script, in JavaScript. */
  readonly modules: ReadonlyMap<string, string>;
  readonly problems: readonly DartProblem[];
  /** Where in a script a place of its text in `files` is, or null if the build has written it. */
  placeOf(path: string, at: number): number | null;
}

const isPrivate = (name: string): boolean => name.startsWith('_');

export const MAIN = 'main.dart';
const HELP = ` import 'package:incline/src/bridge.dart' as incline$;`;

export function libraryOf(incline: string): DartLibrary {
  const { classes, enums, wrappers, names: others } = readDart(incline);
  const nodes = new Map<string, Set<string>>();
  for (const { name, base, fields, methods } of classes) {
    const above = name === 'SceneNode' ? new Set(['js', 'inherited']) : nodes.get(base ?? '');
    if (above !== undefined) nodes.set(name, new Set([...above, ...fields.map((each) => each.name), ...methods.map((each) => each.name)]));
  }
  const open = (names: readonly string[]): string[] => names.filter((name) => !isPrivate(name));
  const [choices, given] = [open(enums.map(({ name }) => name)), open(wrappers)];
  const math = /^export 'dart:math' show ([^;]*);/m.exec(incline)?.[1]!.split(/,\s*/) ?? [];
  return { nodes, enums: new Set(choices), types: new Set([...nodes.keys(), ...choices, ...given]), names: new Set([...open(classes.map(({ name }) => name)), ...choices, ...given, ...open(others), ...math]) };
}

/** What the engine calls, so scripts replace it. */
const HOOKS = new Set(['onReady', 'onUpdate', 'onFixedUpdate', 'onDestroy', 'onHotReload', 'onClick', 'onChange', 'onSubmit']);

const quote = (text: string): string => `'${text.replace(/[\\'$]/g, '\\$&').replaceAll('\n', '\\n')}'`;

/** A file with those that belong to it by `part`. */
interface Library extends Omit<DartScript, 'faults'> { readonly path: string }

type Base = { readonly kind: 'engine'; readonly name: string } | { readonly kind: 'foreign'; readonly path: string; readonly script: ForeignClass } | { readonly kind: 'dart'; readonly of: NodeClass };
interface NodeClass {
  readonly library: Library;
  readonly it: DartClass;
  readonly base: Base;
  /** With what its mixins bring. */
  readonly fields: readonly DartField[];
  readonly methods: DartClass['methods'];
}

const engineOf = ({ base }: NodeClass): string => (base.kind === 'engine' ? base.name : base.kind === 'foreign' ? base.script.engine! : engineOf(base.of));
const keyOf = ({ library, it }: NodeClass): string => `${library.path}#${it.name}`;

/** Reads scripts, and finds out which of their classes are nodes. */
export class DartScripts {
  readonly #libraries = new Map<string, Library>();
  readonly #foreign: ReadonlyMap<string, ForeignScript>;
  readonly library: DartLibrary;
  readonly problems: DartProblem[] = [];
  readonly #found = new Map<DartClass, NodeClass | null>();

  constructor(sources: ReadonlyMap<string, string>, foreign: ReadonlyMap<string, ForeignScript>, library: DartLibrary) {
    this.#foreign = foreign;
    this.library = library;
    const read = new Map([...sources].map(([path, text]) => [path, readDart(text)]));
    for (const [path, { faults, ...script }] of read) {
      this.problems.push(...faults.map(({ at, message }) => ({ path, at, message })));
      if (script.head < 0) continue;
      const parts = script.imports.filter(({ kind }) => kind === 'part').flatMap(({ uri }) => read.get(joinPath(path, uri) ?? '') ?? []);
      this.#libraries.set(path, { path, ...script, classes: [script, ...parts].flatMap(({ classes }) => classes), enums: [script, ...parts].flatMap(({ enums }) => enums) });
    }
  }

  get libraries(): Iterable<Library> { return this.#libraries.values(); }
  get(path: string): Library | undefined { return this.#libraries.get(path); }

  /** What a file gives to those that import it. */
  #exported(path: string, seen = new Set<string>()): Library[] {
    const library = this.#libraries.get(path);
    if (library === undefined || seen.has(path)) return [];
    seen.add(path);
    return [library, ...library.imports.filter(({ kind }) => kind === 'export').flatMap(({ uri }) => this.#exported(joinPath(path, uri) ?? '', seen))];
  }

  /** What stands before the text of a script: Incline, without the names that other files give it. */
  importFor(library: Library): string {
    const given = library.imports.filter(({ kind, prefix }) => kind === 'import' && prefix === null).flatMap(({ uri }) => {
      const path = joinPath(library.path, uri) ?? '';
      return [...this.#exported(path), ...(this.#foreignNames(path) ?? [])];
    }).flatMap(({ classes, enums, wrappers, names }) => [...[...classes, ...enums].map(({ name }) => name), ...wrappers, ...names]);
    const hidden = [...new Set(given)].filter((name) => this.library.names.has(name)).sort();
    return `import 'package:incline/incline.dart'${hidden.length === 0 ? '' : ` hide ${hidden.join(', ')}`};`;
  }

  #foreignNames(path: string): DartScript[] | undefined {
    const script = this.#foreign.get(path);
    return script && [readDart(script.code)];
  }

  #look<T>(library: Library, name: string, own: (library: Library) => T | undefined, foreign: (path: string) => T | undefined = () => undefined): T | undefined {
    const [last, prefix] = name.split('.').reverse() as [string, string?];
    if (prefix === undefined) {
      const here = own(library);
      if (here !== undefined) return here;
    }
    if (isPrivate(last)) return undefined;
    for (const { uri, kind, prefix: as } of library.imports) {
      if (kind !== 'import' || as !== (prefix ?? null)) continue;
      const path = joinPath(library.path, uri) ?? '';
      for (const each of this.#exported(path)) { const found = own(each); if (found !== undefined) return found; }
      const found = foreign(path);
      if (found !== undefined) return found;
    }
    return undefined;
  }

  enumOf(library: Library, name: string): DartEnum | undefined {
    const last = name.split('.').at(-1);
    return this.#look(library, name, ({ enums }) => enums.find((each) => each.name === last));
  }

  /** Whether a type is a class of nodes. */
  isNode(library: Library, name: string): boolean { return /^[\w$.]+$/.test(name) && this.#baseOf(library, name) !== null; }

  /** The other file that has a class or `enum`, as the languages besides Dart can use it. */
  placeOf(library: Library, name: string): { readonly path: string; readonly exported: string | null } | null {
    const last = name.split('.').at(-1)!;
    return this.#look<{ readonly path: string; readonly exported: string | null }>(library, name, (each) => (each !== library && (each.enums.some((other) => other.name === last) || this.isNode(each, last)) ? { path: each.path, exported: null } : undefined), (path) => {
      const script = this.#foreign.get(path)?.classes.find((each) => each.name === last && each.exported !== '');
      return script === undefined ? undefined : { path, exported: script.exported };
    }) ?? null;
  }

  #baseOf(library: Library, name: string): Base | null {
    const last = name.split('.').at(-1)!;
    const found = this.#look<Base | { readonly none: true }>(library, name, (each) => {
      const it = each.classes.find((other) => other.name === last && !other.isMixin);
      if (it === undefined) return undefined;
      const of = this.nodeOf(each, it);
      return of === null ? { none: true } : { kind: 'dart', of };
    }, (path) => {
      const script = this.#foreign.get(path)?.classes.find((each) => each.name === last);
      return script === undefined ? undefined : script.engine === null ? { none: true } : { kind: 'foreign', path, script };
    });
    if (found !== undefined) return 'none' in found ? null : found;
    return this.library.nodes.has(last) ? { kind: 'engine', name: last } : null;
  }

  /** The class with what it extends, or null if it isn't a node. */
  nodeOf(library: Library, it: DartClass): NodeClass | null {
    const known = this.#found.get(it);
    if (known !== undefined) return known;
    // For two classes that extend each other.
    this.#found.set(it, null);
    const base = it.base === null || it.isMixin ? null : this.#baseOf(library, it.base);
    if (base === null) return null;
    const mixins = it.mixins.flatMap((name) => this.#look(library, name, (each) => each.classes.find((other) => other.name === name.split('.').at(-1))) ?? []);
    const own = <T extends { readonly name: string }>(pick: (from: DartClass) => readonly T[]): T[] => [...pick(it), ...mixins.toReversed().flatMap((each) => pick(each).filter(({ name }) => !isPrivate(name)))];
    const node: NodeClass = { library, it, base, fields: own(({ fields }) => fields), methods: own(({ methods }) => methods) };
    this.#found.set(it, node);
    return node;
  }

  /** All nodes in a file, those that others extend first. */
  nodesIn(library: Library): NodeClass[] {
    const depth = (node: NodeClass): number => (node.base.kind === 'dart' ? depth(node.base.of) + 1 : 0);
    return library.classes.flatMap((it) => this.nodeOf(library, it) ?? []).sort((a, b) => depth(a) - depth(b));
  }

  /** The class that is the script of a file, which is the default export in the other languages. */
  scriptIn(library: Library): NodeClass | undefined {
    const open = library.classes.filter(({ name }) => !isPrivate(name)).flatMap((it) => this.nodeOf(library, it) ?? []);
    return open.find(({ it }) => !it.isAbstract) ?? open[0];
  }
}

/** A name that a class has, and what other languages can do with it. */
interface Field { readonly name: string; readonly canRead: boolean; readonly canWrite: boolean; readonly isOwn: boolean }

/** Joins getters and setters, and leaves out what nobody can use. */
function fieldsOf(fields: readonly DartField[]): Field[] {
  const found = new Map<string, Field>();
  for (const { name, kind, isStatic, isFinal, isLate, hasValue } of fields) {
    if (isStatic) continue;
    // Reading it would calculate its value.
    const isLazy = kind === 'field' && isLate && hasValue;
    if (isPrivate(name) && (kind !== 'field' || isFinal || isLazy)) continue;
    const before = found.get(name);
    found.set(name, {
      name, canRead: kind !== 'setter' || (before?.canRead ?? false), canWrite: (kind === 'field' ? !isFinal : kind === 'setter') || (before?.canWrite ?? false), isOwn: kind === 'field' && !isFinal && !isLazy,
    });
  }
  return [...found.values()];
}

const methodsOf = (methods: DartClass['methods']): DartClass['methods'] =>
  methods.filter(({ name, isStatic, parameters }, index) => !isStatic && !isPrivate(name) && !parameters.some(({ isNamed, isOptional }) => isNamed && !isOptional) && methods.findIndex((each) => each.name === name) === index);

/** Calls a method with as many values as there are. */
function callOf(target: string, { parameters }: DartClass['methods'][number]): string {
  const list = parameters.filter(({ isNamed }) => !isNamed);
  const call = (count: number): string => `${target}(${list.slice(0, count).map((_, index) => `given.at(${index})`).join(', ')})`;
  const from = (count: number): string => (count === list.length ? call(count) : `given.length > ${count} ? ${from(count + 1)} : ${call(count)}`);
  return from(list.filter(({ isOptional }) => !isOptional).length);
}

function membersOf(it: string, fields: readonly Field[], methods: DartClass['methods'], isOwn: boolean): string {
  const [read, write, given] = isOwn ? ['()', '(value)', '(given)'] : ['(it)', '(it, value)', '(it, given)'];
  return [
    ...fields.map(({ name, canRead, canWrite }) => {
      const [get, set] = [`${read} => ${it}.${name}`, `${write} => ${it}.${name} = value`];
      return canRead && canWrite ? `..field(${quote(name)}, ${get}, ${set})` : canRead ? `..getter(${quote(name)}, ${get})` : `..setter(${quote(name)}, ${set})`;
    }),
    ...methods.map((each) => `..method(${quote(each.name)}, ${given} => ${callOf(`${it}.${each.name}`, each)})`),
  ].map((line) => `\n      ${line}`).join('');
}

/** The class for nodes whose script extends this one in another language: everything goes through the node. */
function extendable(node: NodeClass): string {
  const { it } = node;
  const chain: NodeClass[] = [];
  for (let each: NodeClass | null = node; each !== null; each = each.base.kind === 'dart' ? each.base.of : null) chain.push(each);
  const seen = <T extends { readonly name: string }>(all: readonly T[]): T[] => all.filter(({ name }, index) => all.findIndex((each) => each.name === name) === index);
  const usable = ({ name }: { readonly name: string }, library: Library): boolean => !isPrivate(name) || library === node.library;
  const allFields = chain.flatMap(({ fields, library }) => fields.filter((each) => usable(each, library)));
  const fields = seen(chain.flatMap(({ fields: each, library }) => fieldsOf(each).filter((other) => usable(other, library))));
  const methods = seen(chain.flatMap(({ methods: each }) => methodsOf(each)));
  const has = (name: string, all: readonly { readonly name: string; readonly isAbstract: boolean }[]): boolean => all.find((each) => each.name === name)?.isAbstract === false;
  const lines = [
    ...fields.filter(({ name }) => !isPrivate(name)).flatMap(({ name, canRead, canWrite }) => [
      ...(canRead ? [`@override get ${name} => incline$.read(js, ${quote(name)});`] : []),
      ...(canWrite ? [`@override set ${name}(value) => incline$.write(js, ${quote(name)}, value);`] : []),
    ]),
    ...methods.filter(({ parameters, hasTypes }) => !hasTypes && !parameters.some(({ isNamed }) => isNamed)).map(({ name, parameters }) => {
      const given = parameters.map((each) => each.name);
      const needed = parameters.filter(({ isOptional }) => !isOptional).map((each) => each.name);
      const others = parameters.filter(({ isOptional }) => isOptional).map((each) => `Object? ${each.name} = incline$.missing`);
      return `@override ${name}(${[...needed, ...(others.length === 0 ? [] : [`[${others.join(', ')}]`])].join(', ')}) => incline$.run(js, ${quote(name)}, [${given.join(', ')}]);`;
    }),
  ];
  const own = membersOf('super', fields.filter(({ name }) => has(name, allFields)), methods.filter(({ name }) => has(name, chain.flatMap((each) => each.methods))), true);
  return `
${it.isBase ? 'final ' : ''}class ${it.name}$ extends ${it.name} implements incline$.Overridden {
${lines.map((line) => `  ${line}`).join('\n')}
  @override
  void own$(incline$.OwnMembers it) => it${own};
}
`;
}

/** What a script says to the program about its classes. It stands at its end, where it also sees what is private. */
function registration(nodes: readonly NodeClass[], enums: readonly string[], isExtended: boolean): string {
  const classes = isExtended ? nodes.filter(({ it }) => canBeExtended(it)) : [];
  const calls = nodes.map((node) => {
    const { it, fields, methods } = node;
    const make = it.isAbstract || it.needs !== null ? 'null' : `() => ${it.name}()`;
    return `  incline$.script<${it.name}>(${quote(keyOf(node))}, ${make}, (it) => it${membersOf('it', fieldsOf(fields), methodsOf(methods), false)}${classes.includes(node) ? `,\n      extended: (${it.name}$, () => ${it.name}$())` : ''});\n`;
  });
  return `\n\nvoid incline$register() {\n${enums.map((name) => `  incline$.enumeration(${name}.values);\n`).join('')}${calls.join('')}}\n${classes.map(extendable).join('')}`;
}
const canBeExtended = ({ name, needs, hasTypes }: DartClass): boolean => !isPrivate(name) && needs === null && !hasTypes;

/** The settings of an exposed field, with those that its type tells. */
export function exposedIn(scripts: DartScripts, library: Library, { type, expose }: DartField): Record<string, unknown> {
  const own = { ...expose! } as Record<string, unknown>;
  const plain = type.replace(/\?$/, '');
  if (own.type === undefined && own.choices === undefined) {
    const { values } = scripts.enumOf(library, plain) ?? {};
    if (values !== undefined) own.choices = values;
  }
  if (own.type === undefined && own.choices === undefined && scripts.isNode(library, plain)) own.type = 'node';
  // A text can only hold the name of a node.
  if (own.type === 'node' && plain === 'String') own.byName = true;
  if (plain === 'int' && own.step === undefined && own.type === undefined && own.choices === undefined) own.step = 1;
  return own;
}

export function makeProgram(sources: ReadonlyMap<string, string>, foreign: ReadonlyMap<string, ForeignScript>, library: DartLibrary, extended: ReadonlySet<string>): DartProgram {
  const scripts = new DartScripts(sources, foreign, library);
  const { problems } = scripts;
  const files = new Map<string, string>();
  const modules = new Map<string, string>();
  const heads = new Map<string, { readonly at: number; readonly size: number }>();
  for (const [path, text] of sources) {
    const at = scripts.get(path);
    if (at === undefined) { files.set(path, text); modules.set(path, 'export {};\n'); continue; }
    const nodes = scripts.nodesIn(at);
    const script = scripts.scriptIn(at);
    for (const node of nodes) check(node, node === script, scripts);
    const words = new Set(text.match(/[A-Z]\w*/g));
    const enums = [...at.enums.map(({ name }) => name), ...[...library.enums].filter((name) => words.has(name) && !at.enums.some((each) => each.name === name))];
    const head = scripts.importFor(at) + HELP;
    heads.set(path, { at: at.head, size: head.length });
    files.set(path, `${text.slice(0, at.head)}${head}${text.slice(at.head)}${registration(nodes.filter(({ it }) => !it.hasTypes), enums, extended.has(path))}`);
    modules.set(path, moduleOf(scripts, at, nodes.filter(({ it }) => !it.hasTypes), script, foreign));
  }
  for (const [path, { code }] of foreign) files.set(path, code);
  const all = [...foreign.keys(), ...[...sources.keys()].filter((path) => scripts.get(path) !== undefined)];
  files.set(MAIN, `import 'package:incline/src/bridge.dart' as incline$;\n${all.map((path, index) => `import ${quote(path)} as s${index};\n`).join('')}\nvoid main() {\n  incline$.begin();\n${all.map((_, index) => `  s${index}.incline$register();\n`).join('')}}\n`);
  return {
    files, main: MAIN, modules, problems,
    placeOf(path, at) {
      const [head, text] = [heads.get(path), sources.get(path)];
      if (text === undefined) return null;
      const place = head === undefined || at < head.at ? at : Math.max(head.at, at - head.size);
      return place > text.length ? null : place;
    },
  };
}

function check({ library, it, base, fields, methods }: NodeClass, isScript: boolean, scripts: DartScripts): void {
  const { problems, library: { nodes } } = scripts;
  const report = (at: number, message: string): void => void problems.push({ path: library.path, at, message });
  if (base.kind === 'foreign' && base.script.isFromDart) report(it.baseAt, `A class in Dart can't extend ${base.script.name}, because that one extends a class in Dart itself. Extend that class here, or write ${base.script.name} in Dart`);
  if (isScript && it.needs !== null && !it.isAbstract) report(it.needs.at, `The scene makes ${it.name} by itself, so its constructor can't need "${it.needs.name}". Give it a value to start with, or set it in onReady`);
  const known = nodes.get(engineOf({ library, it, base, fields, methods })) ?? new Set();
  const isTaken = (name: string): string => `Every node has "${name}" already, and the engine uses it. Give this one another name`;
  for (const { name, at, isStatic, kind } of fields) {
    if (isStatic || !known.has(name) || HOOKS.has(name)) continue;
    report(at, kind !== 'field' ? isTaken(name) : ['position', 'scale'].includes(name) ? `Every node has "${name}" already. Set it in the scene, or in onReady with ${name}.set(x, y)` : `Every node has "${name}" already. To set it, write ${it.name}() { ${name} = …; }`);
  }
  for (const { name, at, isStatic, expose, type } of fields) {
    if (isStatic || expose === null || type.endsWith('?') || !scripts.isNode(library, type)) continue;
    report(at, `The scene can leave out the node, so its field has to be able to hold null. Write @expose ${type}? ${name};`);
  }
  for (const { name, at, isStatic } of methods) if (!isStatic && known.has(name) && !HOOKS.has(name)) report(at, isTaken(name));
}

/** What the engine and the other languages import. */
function moduleOf(scripts: DartScripts, library: Library, nodes: readonly NodeClass[], script: NodeClass | undefined, foreign: ReadonlyMap<string, ForeignScript>): string {
  const lines = ["import * as incline from 'incline';", "import { dart } from 'triangle:dart';"];
  const names = new Map<string, string>();
  const at = (path: string): string => JSON.stringify(`./${relativePath(library.path, path)}`);
  for (const { uri } of library.imports) {
    const path = joinPath(library.path, uri);
    if (path === null || !uri.startsWith('.') && uri.includes(':') || names.has(path)) continue;
    const name = `other${names.size}`;
    names.set(path, name);
    lines.push(`import * as ${name} from ${at(path)};`);
    if (foreign.has(path)) lines.push(`dart.modules[${JSON.stringify(path)}] = ${name};`);
  }
  for (const node of nodes) {
    const { it, base } = node;
    const from = base.kind === 'engine' ? `incline.${base.name}`
      : base.kind === 'foreign' ? `${names.get(base.path)!}.${base.script.exported}`
      : base.of.library === library ? base.of.it.name
      : `${names.get(base.of.library.path) ?? importOf(base.of.library.path)}.${base.of.it.name}`;
    const own = fieldsOf(node.fields);
    const exposed = Object.fromEntries(node.fields.filter(({ expose, isStatic }) => expose !== null && !isStatic).map((field) => [field.name, exposedIn(scripts, library, field)]));
    const definition: Omit<DartDefinition, 'base'> = {
      key: keyOf(node), name: it.name, exposed, fields: own.filter(({ isOwn }) => isOwn).map(({ name }) => name), accessors: own.filter(({ isOwn }) => !isOwn).map(({ name }) => name), methods: methodsOf(node.methods).map(({ name }) => name),
    };
    lines.push(`${isPrivate(it.name) ? '' : 'export '}const ${it.name} = dart.define({ base: ${from}, ...${JSON.stringify(definition)} });`);
  }
  for (const { name, values } of library.enums) if (!isPrivate(name)) lines.push(`export const ${name} = Object.freeze(${JSON.stringify(Object.fromEntries(values.map((each) => [each, each])))});`);
  if (script !== undefined) lines.push(`export { ${script.it.name} as default };`);
  return `${lines.join('\n')}\n`;

  /** A class that comes through the `export` of another file. */
  function importOf(path: string): string {
    const name = `other${names.size}`;
    names.set(path, name);
    lines.push(`import * as ${name} from ${at(path)};`);
    return name;
  }
}
