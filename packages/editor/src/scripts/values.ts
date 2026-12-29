/**
 * What a piece of code can be when the game runs, as far as the scripts show it. TypeScript only knows that the
 * items of `['left', 'right']` are texts. This follows variables, lists, objects, loops and functions back to where
 * their values come from.
 */
import ts from 'typescript-js';
import { lastName, nameOfKey, type Project } from './facts.ts';

/** Something that isn't written as such, like the names that `Object.keys` gives. */
interface Made { readonly text?: string; readonly items?: readonly Value[] }
export type Value = ts.Expression | Made;
const isMade = (value: Value): value is Made => !('kind' in value);

/** A text of which some parts can be unknown. */
export class Text {
  readonly #parts: readonly (string | null)[];
  /** Where it is written, if it is as a whole. */
  readonly node: ts.StringLiteralLike | null;

  constructor(parts: readonly (string | null)[], node: ts.StringLiteralLike | null = null) { this.#parts = parts; this.node = node; }

  get isWhole(): boolean { return this.#parts.every((each) => each !== null); }
  get isUnknown(): boolean { return this.#parts.every((each) => each === null); }
  fits(name: string): boolean { return new RegExp(`^${this.#parts.map((each) => (each === null ? '.*' : each.replace(/[$()*+.?[\\\]^{|}]/g, '\\$&'))).join('')}$`, 's').test(name); }
  with(next: Text): Text { return new Text([...this.#parts, ...next.#parts]); }
  toString(): string { return this.#parts.map((each) => each ?? '…').join(''); }
}

/** Joins what can be there. Null is something unknown, and makes all of it unknown. */
function join<T>(lists: readonly (readonly T[] | null)[]): T[] | null {
  return lists.includes(null) ? null : (lists as readonly (readonly T[])[]).flat();
}

/** What gives one of the items of a list, or a list of some of them. */
const ONE = new Set(['at', 'find', 'findLast', 'pop', 'shift']);
const SOME = new Set(['filter', 'slice', 'splice', 'concat', 'sort', 'toSorted', 'reverse', 'toReversed', 'values', 'fill', 'with', 'flat', 'toSpliced']);
/** What gives each item of a list to a function. */
const EACH = new Set(['forEach', 'map', 'filter', 'some', 'every', 'find', 'findIndex', 'findLast', 'findLastIndex', 'flatMap']);
const MOST = 60;

const isFunction = (node: ts.Node): node is ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration | ts.MethodDeclaration | ts.GetAccessorDeclaration =>
  ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isGetAccessorDeclaration(node);

export class Values {
  readonly #checker: ts.TypeChecker;
  readonly #project: Project;
  /** Whether a type that someone has written ends the search, as in TypeScript. */
  readonly #isTyped: boolean;
  readonly #busy = new Set<object>();

  constructor(checker: ts.TypeChecker, project: Project, isTyped: boolean) {
    this.#checker = checker;
    this.#project = project;
    this.#isTyped = isTyped;
  }

  /** What code that leads back to itself adds is nothing. */
  #once(key: object, find: () => Value[] | null): Value[] | null {
    if (this.#busy.has(key)) return [];
    this.#busy.add(key);
    try { return find(); } finally { this.#busy.delete(key); }
  }

  symbolOf(node: ts.Expression): ts.Symbol | undefined {
    const found = this.#checker.getSymbolAtLocation(ts.isPropertyAccessExpression(node) ? node.name : ts.isElementAccessExpression(node) ? node.argumentExpression : node);
    return found !== undefined && found.flags & ts.SymbolFlags.Alias ? this.#checker.getAliasedSymbol(found) : found;
  }

  /** All that an expression can be, as the code that makes it. Null if that can't be known. */
  of(node: ts.Expression): Value[] | null { return this.#once(node, () => this.#of(node)); }

  #of(node: ts.Expression): Value[] | null {
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node)) return this.of(node.expression);
    if (ts.isConditionalExpression(node)) return join([this.of(node.whenTrue), this.of(node.whenFalse)]);
    if (ts.isBinaryExpression(node)) {
      const { left, right, operatorToken: { kind } } = node;
      if (kind === ts.SyntaxKind.BarBarToken || kind === ts.SyntaxKind.QuestionQuestionToken) return join([this.of(left), this.of(right)]);
      return kind === ts.SyntaxKind.AmpersandAmpersandToken || kind === ts.SyntaxKind.CommaToken || kind === ts.SyntaxKind.EqualsToken ? this.of(right) : [node];
    }
    // Null, and the empty text that a name has before it is set.
    if (node.kind === ts.SyntaxKind.NullKeyword || (ts.isStringLiteralLike(node) && node.text === '')) return [];
    if (ts.isIdentifier(node)) {
      if (node.text === 'undefined') return [];
      const symbol = this.symbolOf(node);
      return symbol === undefined ? null : this.#ofSymbol(symbol);
    }
    if (ts.isPropertyAccessExpression(node)) return this.#member(node, node.name.text);
    if (ts.isElementAccessExpression(node)) {
      const { argumentExpression: key } = node;
      return ts.isStringLiteralLike(key) ? this.#member(node, key.text) : (ts.isNumericLiteral(key) ? this.#itemOf(node.expression, Number(key.text)) : null) ?? this.#itemsOf(node.expression);
    }
    return ts.isCallExpression(node) ? this.#call(node) : [node];
  }

  #ofSymbol(symbol: ts.Symbol): Value[] | null {
    return this.#once(symbol, () => {
      const { declarations = [] } = symbol;
      if (declarations.length === 0 || declarations.some((each) => each.getSourceFile().isDeclarationFile)) return null;
      const found = join([...declarations.map((each) => this.#declared(each)), this.#written(symbol)]);
      return found?.length === 0 ? null : found;
    });
  }

  /** What a variable or a property is set to after it was made. */
  #written(symbol: ts.Symbol): Value[] | null {
    return join(this.#project.writes(symbol.name).filter(({ target }) => this.symbolOf(target) === symbol).map(({ value, how }) => (how === 'value' ? this.of(value) : how === 'element' ? this.#itemsOf(value) : how === 'key' ? this.#keysOf(value) : null)));
  }

  /** What is written behind the name of something. */
  #declared(node: ts.Node): Value[] | null {
    if (this.#isTyped && 'type' in node && node.type !== undefined) return null;
    if (ts.isVariableDeclaration(node)) {
      const loop = node.parent.parent;
      if (ts.isForOfStatement(loop)) return this.#itemsOf(loop.expression);
      if (ts.isForInStatement(loop)) return this.#keysOf(loop.expression);
      return ts.isCatchClause(node.parent) ? null : node.initializer === undefined ? [] : this.of(node.initializer);
    }
    if (ts.isParameter(node)) return this.#parameter(node);
    if (ts.isBindingElement(node)) return this.#bound(node);
    if (ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node)) return node.initializer === undefined ? [] : this.of(node.initializer);
    if (ts.isShorthandPropertyAssignment(node)) { const symbol = this.#checker.getShorthandAssignmentValueSymbol(node); return symbol === undefined ? null : this.#ofSymbol(symbol); }
    if (ts.isGetAccessorDeclaration(node)) return this.#returned(node);
    // `this.x = 1` declares a property in JavaScript. `#written` finds it.
    return ts.isBinaryExpression(node) || ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isIdentifier(node) ? [] : null;
  }

  #parameter(node: ts.ParameterDeclaration): Value[] | null {
    const { parent: call } = node;
    const first = node.initializer === undefined ? [] : this.of(node.initializer);
    const index = call.parameters.indexOf(node);
    if (node.dotDotDotToken !== undefined || !isFunction(call)) return null;
    const given = call.parent;
    if (ts.isCallExpression(given) && ts.isPropertyAccessExpression(given.expression)) {
      const { expression: list, name: { text: method } } = given.expression;
      return (EACH.has(method) && index === 0) || /^(?:sort|toSorted)$/.test(method) || (/^reduce/.test(method) && index === 1) ? join([first, this.#itemsOf(list)]) : null;
    }
    const owner = ts.isVariableDeclaration(given) || ts.isPropertyAssignment(given) || ts.isPropertyDeclaration(given) ? given : ts.isParenthesizedExpression(given) && ts.isVariableDeclaration(given.parent) ? given.parent : call;
    const name = nameOfKey(owner.name as ts.PropertyName | undefined);
    const symbol = name === null ? undefined : this.#checker.getSymbolAtLocation(owner.name!);
    const calls = symbol === undefined ? [] : this.#project.calls(name!).filter(({ expression }) => this.symbolOf(expression) === symbol);
    return join([first, ...calls.map(({ arguments: values }) => (values.slice(0, index + 1).some(ts.isSpreadElement) ? null : values[index] === undefined ? [] : this.of(values[index])))]);
  }

  /** `key` in `const { key } = …` and in `([key, value]) => …`. */
  #bound(node: ts.BindingElement): Value[] | null {
    const { parent: pattern } = node;
    const sources = node.dotDotDotToken === undefined ? this.#declared(pattern.parent) : null;
    if (sources === null) return null;
    const name = nameOfKey(node.propertyName ?? node.name);
    const index = (pattern.elements as readonly ts.ArrayBindingElement[]).indexOf(node);
    const found = sources.map((each) => (ts.isArrayBindingPattern(pattern) ? this.#item(each, index) : name === null ? null : this.#property(each, name)));
    return join([...found, node.initializer === undefined ? [] : this.of(node.initializer)]);
  }

  /** `LIST[2]`, where the list is written in the script and stays as it is. */
  #itemOf(node: ts.Expression, index: number): Value[] | null {
    const lists = this.of(node);
    return lists === null || lists.length === 0 || this.#added(node)?.length !== 0 ? null : join(lists.map((each) => (!isMade(each) && this.#addedAtHome(each)?.length !== 0 ? null : this.#item(each, index))));
  }

  #item(list: Value, index: number): Value[] | null {
    if (isMade(list)) return list.items?.[index] === undefined ? null : this.#again(list.items[index]);
    if (!ts.isArrayLiteralExpression(list) || list.elements.slice(0, index + 1).some(ts.isSpreadElement)) return null;
    return list.elements[index] === undefined ? [] : this.of(list.elements[index]);
  }

  #again(value: Value): Value[] | null { return isMade(value) ? [value] : this.of(value); }

  #property(object: Value, name: string): Value[] | null {
    if (isMade(object) || !ts.isObjectLiteralExpression(object)) return null;
    const found = object.properties.findLast((each) => nameOfKey(each.name) === name);
    return found !== undefined ? this.#declared(found) : object.properties.some((each) => nameOfKey(each.name) === null) ? null : [];
  }

  #member(node: ts.PropertyAccessExpression | ts.ElementAccessExpression, name: string): Value[] | null {
    const symbol = this.symbolOf(node);
    const objects = node.expression.kind === ts.SyntaxKind.ThisKeyword ? null : this.of(node.expression);
    const found = objects === null || objects.length === 0 ? null : join(objects.map((each) => this.#property(each, name)));
    if (found !== null) return symbol === undefined ? found : join([found, this.#written(symbol)]);
    return symbol === undefined ? null : this.#ofSymbol(symbol);
  }

  /** What can be in a list, or in an object under any name. */
  #itemsOf(node: ts.Expression): Value[] | null {
    const lists = this.of(node);
    if (lists === null) return null;
    const found = join([...lists.map((each) => this.#items(each)), this.#added(node)]);
    return found?.length === 0 ? null : found;
  }

  /** What is put into a list later, under this name. */
  #added(node: ts.Expression | ts.Identifier): Value[] | null {
    const name = lastName(node);
    const symbol = name === null ? undefined : this.symbolOf(node);
    return symbol === undefined ? [] : this.#once(node, () => join(this.#project.additions(name!).filter(({ list }) => this.symbolOf(list) === symbol).flatMap(({ values }) => values.map((each) => this.of(each)))));
  }

  /** The same under the name that it was first given, as in `const keys = []`. */
  #addedAtHome({ parent }: ts.Expression): Value[] | null {
    const home = ts.isVariableDeclaration(parent) || ts.isPropertyDeclaration(parent) || ts.isPropertyAssignment(parent) ? parent.name : ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken ? parent.left : null;
    return home !== null && (ts.isIdentifier(home) || ts.isPropertyAccessExpression(home)) ? this.#added(home) : [];
  }

  #items(list: Value): Value[] | null {
    if (isMade(list)) return list.items === undefined ? null : join(list.items.map((each) => this.#again(each)));
    if (ts.isArrayLiteralExpression(list)) return join([...list.elements.map((each) => (ts.isSpreadElement(each) ? this.#itemsOf(each.expression) : ts.isOmittedExpression(each) ? [] : this.of(each))), this.#addedAtHome(list)]);
    if (ts.isObjectLiteralExpression(list)) return join([...list.properties.map((each) => this.#declared(each)), this.#addedAtHome(list)]);
    if (ts.isNewExpression(list) && ts.isIdentifier(list.expression) && /^(?:Set|Map)$/.test(list.expression.text)) {
      const [first] = list.arguments ?? [];
      return join([first === undefined ? [] : this.#itemsOf(first), this.#addedAtHome(list)]);
    }
    return null;
  }

  #entriesOf(node: ts.Expression): (readonly [string, ts.ObjectLiteralElementLike])[] | null {
    return join((this.of(node) ?? [{}]).map((each) => {
      if (isMade(each) || !ts.isObjectLiteralExpression(each)) return null;
      const entries = each.properties.map((property) => [nameOfKey(property.name), property] as const);
      return entries.some(([name]) => name === null) ? null : (entries as [string, ts.ObjectLiteralElementLike][]);
    }));
  }

  #keysOf(node: ts.Expression): Value[] | null { return this.#entriesOf(node)?.map(([text]) => ({ text })) ?? null; }

  #list(items: Value[] | null): Value[] | null { return items === null ? null : [{ items }]; }

  #call(node: ts.CallExpression): Value[] | null {
    const { expression: callee, arguments: given } = node;
    const [first] = given;
    if (ts.isIdentifier(callee)) {
      // Those that stand for the loops of CoffeeScript. See coffee-shadow.ts
      if (callee.text === '__triEach') return this.#list(this.#itemsOf(first!));
      if (callee.text === '__triValue') return this.#itemsOf(first!);
    } else if (ts.isPropertyAccessExpression(callee)) {
      const { expression: object, name: { text: method } } = callee;
      if (ts.isIdentifier(object) && first !== undefined) {
        if (object.text === 'Object') {
          if (method === 'keys') return this.#list(this.#keysOf(first));
          if (method === 'values') return this.#list(this.#itemsOf(first));
          if (method === 'entries') return this.#list(join((this.#entriesOf(first) ?? [null]).map((entry) => entry && (this.#declared(entry[1])?.map((value): Value => ({ items: [{ text: entry[0] }, value] })) ?? null))));
        }
        if (object.text === 'Random') return method === 'pick' || method === 'weighted' ? this.#itemsOf(first) : method === 'shuffle' ? this.#list(this.#itemsOf(first)) : null;
        if (object.text === 'Array' && method === 'from' && given.length === 1) return this.#list(this.#itemsOf(first));
      }
      if (ONE.has(method)) return this.#itemsOf(object);
      if (SOME.has(method)) return this.#list(join([this.#itemsOf(object), ...(method === 'concat' ? given.map((each) => this.#itemsOf(each)) : [])]));
      if (method === 'map' && first !== undefined && isFunction(first)) return this.#list(this.#returned(first));
      if (method === 'get') return join((this.#itemsOf(object) ?? [{}]).map((each) => (isMade(each) || !ts.isArrayLiteralExpression(each) ? (isMade(each) ? null : [each]) : this.#item(each, 1))));
      if (method === 'split' && first !== undefined && ts.isStringLiteralLike(first)) return this.#list(this.#changed(object, (text) => text.split(first.text)));
      if (given.length === 0 && /^(?:to(?:Low|Upp)erCase|trim)$/.test(method)) return this.#changed(object, (text) => [text[method as 'trim']()]);
    }
    const [own] = this.symbolOf(callee)?.declarations ?? [];
    const made = own !== undefined && 'initializer' in own ? (own.initializer as ts.Expression) : own;
    return made !== undefined && isFunction(made) ? this.#returned(made) : null;
  }

  #changed(node: ts.Expression, change: (text: string) => string[]): Value[] | null {
    const texts = this.texts(node);
    return texts === null || texts.some(({ isWhole }) => !isWhole) ? null : texts.flatMap((each) => change(String(each)).map((text) => ({ text })));
  }

  #returned(node: Parameters<typeof isFunction>[0] & ts.FunctionLikeDeclaration): Value[] | null {
    const { body } = node;
    if (body === undefined || (this.#isTyped && node.type !== undefined) || ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Async || ('asteriskToken' in node && node.asteriskToken !== undefined)) return null;
    if (!ts.isBlock(body)) return this.of(body);
    const found: (Value[] | null)[] = [];
    const visit = (each: ts.Node): void => {
      if (ts.isReturnStatement(each)) found.push(each.expression === undefined ? [] : this.of(each.expression));
      else if (!ts.isFunctionLike(each) && !ts.isClassLike(each)) ts.forEachChild(each, visit);
    };
    visit(body);
    return join(found);
  }

  /** All texts that an expression can be. Null if it can be any. */
  texts(node: ts.Expression): Text[] | null {
    // TypeScript knows some that this doesn't, such as those of the engine.
    return this.#allTexts(this.of(node)) ?? this.#few(this.#textsOfType(node) ?? []);
  }

  /** The same for what is in a list. */
  textsIn(list: ts.Expression): Text[] | null { return this.#allTexts(this.#itemsOf(list)); }

  #allTexts(values: readonly Value[] | null): Text[] | null {
    return values === null || values.length === 0 ? null : this.#few(join(values.map((each) => this.#textsOf(each))) ?? []);
  }

  #few(found: readonly Text[]): Text[] | null {
    const texts = [...new Map(found.map((each) => [String(each), each])).values()];
    return texts.length === 0 || texts.length > MOST || texts.some(({ isUnknown }) => isUnknown) ? null : texts;
  }

  #textsOf(value: Value): Text[] | null {
    if (isMade(value)) return value.text === undefined ? null : [new Text([value.text])];
    if (ts.isStringLiteralLike(value)) return [new Text([value.text], value)];
    if (ts.isNumericLiteral(value)) return [new Text([value.text])];
    if (ts.isTemplateExpression(value)) return value.templateSpans.reduce((texts, { expression, literal }) => this.#behind(this.#behind(texts, this.#part(expression)), [new Text([literal.text])]), [new Text([value.head.text])]);
    if (ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.PlusToken) return this.#behind(this.#part(value.left), this.#part(value.right));
    return this.#textsOfType(value);
  }

  #part(node: ts.Expression): Text[] { return this.texts(node) ?? [new Text([null])]; }
  #behind(first: readonly Text[], second: readonly Text[]): Text[] { return first.length * second.length > MOST ? [new Text([null])] : first.flatMap((a) => second.map((b) => a.with(b))); }

  #textsOfType(node: ts.Expression): Text[] | null {
    const type = this.#checker.getTypeAtLocation(node);
    const all = type.isUnion() ? type.types : [type];
    return all.every((each) => each.isStringLiteral()) ? all.map((each) => new Text([(each as ts.StringLiteralType).value])) : null;
  }
}
