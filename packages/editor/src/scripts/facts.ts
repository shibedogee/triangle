/**
 * What the scripts of a project do, as far as that can be seen without types: what they set, call and ask for. It
 * is found once for each file, and again when the file changes.
 */
import ts from 'typescript-js';

/** Something that is set somewhere: to a value, or in turn to what is in a list or to the names in an object. */
export interface Write { readonly target: ts.Expression; readonly value: ts.Expression; readonly how: 'value' | 'element' | 'key' | 'unknown' }
/** `list.push(a, b)` and the like. */
export interface Addition { readonly list: ts.Expression; readonly values: readonly ts.Expression[] }

interface Class {
  readonly node: ts.Node;
  /** Empty if it has none. */
  readonly name: string;
  readonly bases: readonly string[];
  readonly members: Set<string>;
  /** Those of its members that nothing can be set to. */
  readonly fixed: ReadonlySet<string>;
  isOpen: boolean;
}

interface Facts {
  readonly writes: Map<string, Write[]>;
  readonly additions: Map<string, Addition[]>;
  readonly calls: Map<string, ts.CallExpression[]>;
  readonly classes: Class[];
  /** Names of properties that are set on something other than `this`. */
  readonly written: Set<string>;
  readonly read: Set<string>;
  /** Names of properties that a script looks for before it uses them, as in `if (node.hurt)`. */
  readonly asked: Set<string>;
  /** Names that a script looks for with `typeof`. */
  readonly askedNames: Set<string>;
  /** Names that a script gives to all others, as in `window.score = 0`. */
  readonly globals: Set<string>;
  /** All that is written in quotes, except for the nodes that a script looks for, and the names in objects. */
  readonly texts: Set<string>;
  /** The names of the nodes in scenes and prefabs, and of the files. The editor lists them in a file of types. */
  readonly nodes: Set<string>;
  readonly assets: Set<string>;
}

/** What an element is added with, and from which argument on. */
const ADDS: ReadonlyMap<string, number> = new Map([['push', 0], ['unshift', 0], ['add', 0], ['fill', 0], ['splice', 2], ['set', 1], ['with', 1], ['concat', 0]]);
export const isAdding = (method: string): boolean => ADDS.has(method);

const put = <T>(map: Map<string, T[]>, name: string, value: T): void => { const list = map.get(name); if (list === undefined) map.set(name, [value]); else list.push(value); };
const isThis = (node: ts.Node): boolean => node.kind === ts.SyntaxKind.ThisKeyword;
const isPage = (node: ts.Node): boolean => ts.isIdentifier(node) && /^(?:window|globalThis|self)$/.test(node.text);

/** The last name of what is set or called: `b` of `a.b` and of `a['b']`. */
export function lastName(node: ts.Expression): string | null {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  return ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : null;
}

export const nameOfKey = (name: ts.PropertyName | ts.BindingName | undefined): string | null =>
  name !== undefined && (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name) || ts.isPrivateIdentifier(name)) ? name.text : null;

const { SyntaxKind } = ts;
const EITHER: ReadonlySet<ts.SyntaxKind> = new Set([SyntaxKind.AmpersandAmpersandToken, SyntaxKind.BarBarToken, SyntaxKind.QuestionQuestionToken]);
const EQUAL: ReadonlySet<ts.SyntaxKind> = new Set([SyntaxKind.EqualsEqualsToken, SyntaxKind.EqualsEqualsEqualsToken, SyntaxKind.ExclamationEqualsToken, SyntaxKind.ExclamationEqualsEqualsToken]);
const SETS: ReadonlySet<ts.SyntaxKind> = new Set([SyntaxKind.EqualsToken, SyntaxKind.BarBarEqualsToken, SyntaxKind.QuestionQuestionEqualsToken, SyntaxKind.AmpersandAmpersandEqualsToken]);
const isNothing = (node: ts.Expression): boolean => node.kind === SyntaxKind.NullKeyword || (ts.isIdentifier(node) && node.text === 'undefined');

/** Whether code only looks if something is there. */
function isAsked(node: ts.Expression): boolean {
  const { parent } = node;
  if (ts.isParenthesizedExpression(parent)) return isAsked(parent);
  if (ts.isIfStatement(parent) || ts.isWhileStatement(parent) || ts.isDoStatement(parent)) return parent.expression === node;
  if (ts.isConditionalExpression(parent)) return parent.condition === node;
  if (ts.isPrefixUnaryExpression(parent)) return parent.operator === SyntaxKind.ExclamationToken;
  if (ts.isTypeOfExpression(parent)) return true;
  if (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent) || ts.isCallExpression(parent)) return parent.expression === node && parent.questionDotToken !== undefined;
  if (!ts.isBinaryExpression(parent)) return false;
  const { left, right, operatorToken: { kind } } = parent;
  if (EITHER.has(kind)) return left === node || isAsked(parent);
  return EQUAL.has(kind) && isNothing(left === node ? right : left);
}

const cache = new WeakMap<ts.SourceFile, Facts>();

function factsOf(file: ts.SourceFile): Facts {
  const known = cache.get(file);
  if (known !== undefined) return known;
  const facts: Facts = { writes: new Map(), additions: new Map(), calls: new Map(), classes: [], written: new Set(), read: new Set(), asked: new Set(), askedNames: new Set(), globals: new Set(), texts: new Set(), nodes: new Set(), assets: new Set() };
  cache.set(file, facts);

  const write = (target: ts.Expression, value: ts.Expression, how: Write['how'], around: Class | null): void => {
    if (ts.isParenthesizedExpression(target)) return write(target.expression, value, how, around);
    if (ts.isArrayLiteralExpression(target)) return target.elements.forEach((each) => write(ts.isSpreadElement(each) ? each.expression : each, value, 'unknown', around));
    if (ts.isObjectLiteralExpression(target)) return target.properties.forEach((each) => { if (ts.isPropertyAssignment(each)) write(each.initializer, value, 'unknown', around); else if (ts.isShorthandPropertyAssignment(each)) write(each.name, value, 'unknown', around); });
    if (ts.isBinaryExpression(target)) return write(target.left, value, how, around);
    const name = lastName(target);
    if (name !== null) put(facts.writes, name, { target, value, how });
    // While a line is written, anything can be on the left, such as `1 = 2`.
    if (!ts.isPropertyAccessExpression(target) && !ts.isElementAccessExpression(target)) return;
    const { expression: object } = target;
    if (name === null) {
      if (isThis(object) && around !== null) around.isOpen = true;
      const list = lastName(object);
      if (list !== null) put(facts.additions, list, { list: object, values: [value] });
    } else if (isThis(object)) around?.members.add(name);
    else (isPage(object) ? facts.globals : facts.written).add(name);
  };

  /** `Object.assign(node, { speed: 1 })` */
  const assign = ([target, ...sources]: readonly ts.Expression[], around: Class | null): void => {
    if (target === undefined) return;
    for (const source of sources) {
      if (!ts.isObjectLiteralExpression(source)) { if (isThis(target) && around !== null) around.isOpen = true; continue; }
      for (const { name } of source.properties) {
        const key = nameOfKey(name);
        if (key !== null) (isThis(target) ? around?.members : isPage(target) ? facts.globals : facts.written)?.add(key);
      }
    }
  };

  const call = (node: ts.CallExpression, around: Class | null): void => {
    const { expression: callee, arguments: given } = node;
    const name = lastName(callee);
    if (name === null) return;
    put(facts.calls, name, node);
    if (!ts.isPropertyAccessExpression(callee)) return;
    const { expression: object } = callee;
    if (ts.isIdentifier(object) && object.text === 'Object') {
      if (name === 'assign') assign(given, around);
      if (name === 'defineProperty' && given[1] !== undefined && ts.isStringLiteralLike(given[1])) (isThis(given[0]!) ? around?.members : facts.written)?.add(given[1].text);
    }
    const list = lastName(object);
    if (ADDS.has(name) && list !== null) put(facts.additions, list, { list: object, values: given.slice(ADDS.get(name)) });
  };

  const visit = (node: ts.Node, around: Class | null): void => {
    let inside = around;
    if (ts.isClassLike(node) || ts.isInterfaceDeclaration(node)) {
      const bases = (node.heritageClauses ?? []).flatMap(({ types }) => types.map(({ expression }) => lastName(expression))).filter((each) => each !== null);
      const all = node.members as readonly (ts.ClassElement | ts.TypeElement)[];
      const named = (list: typeof all): Set<string> => new Set(list.map(({ name }) => nameOfKey(name)).filter((each) => each !== null));
      const setters = named(all.filter(ts.isSetAccessor));
      const fixed = named(all.filter((each) => ts.isMethodDeclaration(each) || ts.isGetAccessor(each) || (ts.canHaveModifiers(each) && ts.getModifiers(each)?.some(({ kind }) => kind === SyntaxKind.ReadonlyKeyword))));
      inside = { node, name: node.name?.text ?? '', bases, members: named(all), fixed: new Set([...fixed].filter((each) => !setters.has(each))), isOpen: false };
      facts.classes.push(inside);
    } else if (ts.isBinaryExpression(node)) {
      const { left, right, operatorToken: { kind } } = node;
      if (kind === SyntaxKind.InKeyword && ts.isStringLiteralLike(left)) facts.asked.add(left.text);
      else if (kind >= SyntaxKind.FirstAssignment && kind <= SyntaxKind.LastAssignment) {
        if (SETS.has(kind)) write(left, right, 'value', around);
        // `text += 'x'` can become anything.
        else if (kind === SyntaxKind.PlusEqualsToken && lastName(left) !== null) put(facts.writes, lastName(left)!, { target: left, value: right, how: 'unknown' });
        if (kind === SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(left)) {
          visit(left.expression, around);
          return visit(right, around);
        }
      }
    } else if ((ts.isForOfStatement(node) || ts.isForInStatement(node)) && !ts.isVariableDeclarationList(node.initializer)) write(node.initializer, node.expression, ts.isForOfStatement(node) ? 'element' : 'key', around);
    else if (ts.isCallExpression(node)) call(node, around);
    else if (ts.isStringLiteralLike(node) && !(ts.isCallExpression(node.parent) && lastName(node.parent.expression) === 'find')) facts.texts.add(node.text);
    else if (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) facts.texts.add(nameOfKey(node.name) ?? '');
    else if (ts.isTypeOfExpression(node) && ts.isIdentifier(node.expression)) facts.askedNames.add(node.expression.text);
    else if (ts.isBindingElement(node)) { const name = nameOfKey(node.propertyName ?? node.name); if (name !== null) facts.read.add(name); }
    else if (ts.isPropertyAccessExpression(node)) {
      facts.read.add(node.name.text);
      if (isAsked(node)) facts.asked.add(node.name.text);
    }
    ts.forEachChild(node, (child) => visit(child, inside));
  };
  const list = (type: ts.TypeNode | undefined, names: Set<string>): void => {
    if (type === undefined) return;
    if (ts.isUnionTypeNode(type)) type.types.forEach((each) => list(each, names));
    else if (ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal)) names.add(type.literal.text);
  };
  // Files of types only have classes and interfaces, some of them in blocks.
  const declared = (node: ts.Node): void => { 
    if (ts.isInterfaceDeclaration(node) && node.name.text === 'ProjectNames') for (const { name, type } of node.members.filter(ts.isPropertySignature)) { const kind = nameOfKey(name); if (kind === 'nodes' || kind === 'assets') list(type, facts[kind]); }
    if (ts.isInterfaceDeclaration(node) || ts.isClassDeclaration(node)) visit(node, null);
    else if (ts.isModuleDeclaration(node) || ts.isModuleBlock(node)) ts.forEachChild(node, declared);
  };
  ts.forEachChild(file, file.isDeclarationFile ? declared : (child) => visit(child, null));
  return facts;
}

type NamesOf = 'written' | 'read' | 'asked' | 'askedNames' | 'globals' | 'texts';

/** The facts of all scripts of a project, and of the types that they use. */
export class Project {
  readonly #scripts: readonly Facts[];
  readonly #all: readonly Facts[];
  #classes: ReadonlyMap<string, readonly Class[]> | null = null;
  #heirs: ReadonlyMap<string, readonly Class[]> | null = null;

  constructor(files: readonly ts.SourceFile[]) {
    this.#scripts = files.filter(({ isDeclarationFile }) => !isDeclarationFile).map(factsOf);
    this.#all = files.map(factsOf);
  }

  get nodes(): readonly string[] { return this.#all.flatMap(({ nodes }) => [...nodes]); }
  get assets(): readonly string[] { return this.#all.flatMap(({ assets }) => [...assets]); }
  has(what: NamesOf, name: string): boolean { return this.#scripts.some((each) => each[what].has(name)); }
  writes(name: string): readonly Write[] { return this.#scripts.flatMap((each) => each.writes.get(name) ?? []); }
  additions(name: string): readonly Addition[] { return this.#scripts.flatMap((each) => each.additions.get(name) ?? []); }
  calls(name: string): readonly ts.CallExpression[] { return this.#scripts.flatMap((each) => each.calls.get(name) ?? []); }

  #named(name: string): readonly Class[] {
    if (this.#classes === null) {
      const classes = new Map<string, Class[]>();
      for (const each of this.#all.flatMap((facts) => facts.classes)) put(classes, each.name, each);
      this.#classes = classes;
    }
    return this.#classes.get(name) ?? [];
  }

  /** The classes that extend one, also through others. */
  #below(name: string): ReadonlySet<Class> {
    if (this.#heirs === null) {
      const heirs = new Map<string, Class[]>();
      for (const each of this.#all.flatMap((facts) => facts.classes)) for (const base of each.bases) put(heirs, base, each);
      this.#heirs = heirs;
    }
    const found = new Set<Class>();
    const add = (base: string): void => { for (const each of this.#heirs!.get(base) ?? []) if (!found.has(each)) { found.add(each); if (each.name !== '') add(each.name); } };
    add(name);
    return found;
  }

  #hasMember(one: Class, member: string, seen = new Set<Class>()): boolean {
    if (seen.has(one)) return false;
    seen.add(one);
    return one.isOpen || one.members.has(member) || one.bases.some((base) => this.#named(base).some((each) => this.#hasMember(each, member, seen)));
  }

  /** Whether something that is said to be of a class can have a member: from a class below it, or in a way that TypeScript doesn't follow. */
  canHave(what: ts.Symbol, member: string): boolean {
    const own = (what.declarations ?? []).flatMap((node) => this.#named(nameOfKey((node as ts.ClassDeclaration).name) ?? '').filter((each) => each.node === node));
    return own.some((each) => this.#hasMember(each, member) || this.#canHaveBelow(each.name, member));
  }

  #canHaveBelow(name: string, member: string): boolean { return name !== '' && [...this.#below(name)].some((each) => this.#hasMember(each, member)); }

  /** The same for a node of which nothing else is known. */
  canNodeHave(member: string): boolean { return this.#canHaveBelow('SceneNode', member); }

  /** The same for a member that can be set. */
  canNodeSet(member: string): boolean { return [...this.#below('SceneNode')].some((each) => each.members.has(member) && !each.fixed.has(member)); }
}
