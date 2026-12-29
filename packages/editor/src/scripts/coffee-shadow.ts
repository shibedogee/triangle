/**
 * Writes a CoffeeScript syntax tree as JavaScript that TypeScript understands well. This code never runs. The
 * compiler's own JavaScript hides much from TypeScript: fields come after the class, loops become counters, and
 * comments with types move. Here a field is a field and a loop goes through its list, and each word knows its
 * place in the CoffeeScript.
 */

/** A node of the compiler's tree. The compiler has no types for them. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Tree = { readonly type: string; readonly range: readonly [number, number] } & Readonly<Record<string, any>>;

/** A word that is the same in both. A copy is written by us once more, so places in the CoffeeScript don't lead to it. */
export interface Piece { readonly js: number; readonly source: number; readonly length: number; readonly isCopy: boolean }
/** What an expression has become as a whole. */
export interface Stretch { readonly js: number; readonly end: number; readonly from: number; readonly to: number }
export interface Shadow { readonly js: string; readonly pieces: readonly Piece[]; readonly stretches: readonly Stretch[] }

/** Stands where the cursor is while code is completed. */
export const MARK = '__tri__';

/** What the written code uses. It is a file beside the scripts. */
export const HELPERS = `
declare function __triEach<T>(list: ArrayLike<T>): T[];
declare function __triIn<T>(value: unknown, list: ArrayLike<T>): boolean;
declare function __triRange(from: number, to?: number): number[];
declare function __triValue<T>(of: T): T[keyof T];
declare function __triModulo(a: number, b: number): number;
type __TriParameter<Base, Name, At> = Base extends abstract new (...args: any) => infer Node
  ? Name extends keyof Node ? Node[Name] extends (...args: infer All) => any ? At extends keyof All ? All[At] : any : any : any : any;
type __TriNames<Node> = readonly (string & keyof Node)[];
type __TriOptions<Node> = { readonly [Name in keyof Node]?: import('incline').ExposeOptions };
type __TriExposed = readonly string[] | Readonly<Record<string, object>>;
`;

type Part = string | Word | Whole | readonly Part[];
interface Word { readonly at: number; readonly word: string; readonly isCopy: boolean }
interface Whole { readonly from: number; readonly to: number; readonly inside: Part }

/** A comment that describes what is below it: `#** …`, `###** … ###`, and `###* … ###`, which CoffeeScript has always had. */
interface Doc { readonly range: readonly [number, number]; readonly lines: readonly Word[]; readonly isLine: boolean }

function docsOf(comments: readonly Tree[], source: string): readonly Doc[] {
  const docs: Doc[] = [];
  for (const { type, value, range: [from, to] } of comments) {
    const isLine = type === 'CommentLine';
    const stars = /^\**/.exec(value)![0].length;
    // More of them are a line that someone has drawn.
    if (stars !== 2 && (isLine || stars !== 1)) continue;
    const line: Word = { at: from + (isLine ? 1 : 3) + stars, word: value.slice(stars).replaceAll('*/', '∗/'), isCopy: false };
    const last = docs.at(-1);
    // Lines right below each other are one comment.
    if (isLine && last?.isLine && /^\r?\n[^\S\n]*$/.test(source.slice(last.range[1], from))) docs[docs.length - 1] = { range: [last.range[0], to], lines: [...last.lines, line], isLine };
    else docs.push({ range: [from, to], lines: [line], isLine });
  }
  return docs;
}

/** What happens to the value of the last expression of a block. */
type Sink = { readonly kind: 'none' } | { readonly kind: 'return' } | { readonly kind: 'set' | 'push'; readonly name: string };
const NONE: Sink = { kind: 'none' };
const RETURN: Sink = { kind: 'return' };

const isTree = (value: unknown): value is Tree => typeof value === 'object' && value !== null && 'type' in value && 'range' in value;
/** The nodes right below, in the order of the code. */
export const below = (node: Tree): Tree[] => Object.entries(node).flatMap(([key, value]) => (key === 'comments' || key === 'tokens' ? [] : Array.isArray(value) ? value.filter(isTree) : isTree(value) ? [value] : [])).sort((a, b) => a.range[0] - b.range[0]);
const isFunction = ({ type }: Tree): boolean => type === 'FunctionExpression' || type === 'ArrowFunctionExpression' || type === 'ClassMethod';
const isClass = ({ type }: Tree): boolean => type === 'ClassDeclaration' || type === 'ClassExpression';
/** What stands in a function as a statement in JavaScript, but can be a value in CoffeeScript. */
const isBlock = ({ type }: Tree): boolean => type === 'For' || type === 'WhileStatement' || type === 'SwitchStatement' || type === 'TryStatement' || type === 'IfStatement';
const isJump = ({ type }: Tree): boolean => type === 'ReturnStatement' || type === 'ThrowStatement' || type === 'BreakStatement' || type === 'ContinueStatement';

// Variables. CoffeeScript doesn't declare them, so it has to be found out where each begins.

interface Scope { readonly parent: Scope | null; readonly variables: Map<string, Variable> }
interface Variable {
  readonly name: string;
  readonly scope: Scope;
  /** The name or pattern that sets it for the first time, and the name in it. */
  readonly target: Tree | null;
  readonly first: Tree | null;
  /** What it is set to, wherever that is. Null if that says nothing about its type. */
  readonly values: (Tree | null)[];
  isCaptured: boolean;
  /** Whether a function inside sets it, which TypeScript doesn't follow. */
  isSetInside: boolean;
  uses: number;
}

const NUMBERS = new Set(['-', '*', '/', '%', '**', '//', '%%', '<<', '>>', '>>>', '&', '|', '^']);
/** What a value certainly is, as far as that can be seen without types. */
function kindOf(value: Tree | null): string | null {
  switch (value?.type) {
    case 'NumericLiteral': return 'number';
    case 'StringLiteral': case 'TemplateLiteral': return 'string';
    case 'BooleanLiteral': return 'boolean';
    case 'UnaryExpression': return value.operator === '-' || value.operator === '+' ? 'number' : value.operator === 'not' || value.operator === '!' ? 'boolean' : null;
    case 'BinaryExpression': return NUMBERS.has(value.operator) ? 'number' : value.operator === '+' && kindOf(value.left) === kindOf(value.right) ? kindOf(value.left) : null;
    default: return null;
  }
}

class Variables {
  readonly scopes = new Map<Tree, Scope>();
  /** The targets that become `var x = …`. All other variables are declared at the start of their function. */
  readonly declared = new Set<Tree>();
  readonly #targets = new Map<Tree, { readonly names: Variable[]; canDeclare: boolean }>();
  readonly #later: (() => void)[] = [];
  readonly #hasDocs: (node: Tree) => boolean;

  constructor(program: Tree, hasDocs: (node: Tree) => boolean) {
    this.#hasDocs = hasDocs;
    const scope = this.#scope(program, null);
    below(program).forEach((each) => this.#look(each, scope));
    this.#later.forEach((run) => run());
    for (const [target, { names, canDeclare }] of this.#targets) {
      if (canDeclare && names.length > 0 && names.every((each) => each.target === target && this.#isPlain(each))) this.declared.add(target);
    }
  }

  /** The variables that a function has to declare at its start. */
  loose(node: Tree): Variable[] {
    return [...this.scopes.get(node)!.variables.values()].filter(({ target, uses }) => target !== null && !this.declared.has(target) && !(target.type === 'CatchClause' && uses <= 0));
  }

  /** Whether the first value tells the type. Otherwise TypeScript follows what is set, which ends at functions inside. */
  #isPlain({ values, isCaptured, target }: Variable): boolean {
    if (values.length === 1 || this.#hasDocs(target!)) return true;
    const kind = kindOf(values[0]!);
    return isCaptured && kind !== null && values.every((each) => kindOf(each) === kind);
  }

  #scope(node: Tree, parent: Scope | null): Scope {
    const scope: Scope = { parent, variables: new Map() };
    this.scopes.set(node, scope);
    return scope;
  }

  #find(name: string, scope: Scope | null): Variable | undefined {
    for (let each = scope; each !== null; each = each.parent) {
      const found = each.variables.get(name);
      if (found !== undefined) return found;
    }
    return undefined;
  }

  #use(name: string, scope: Scope): void {
    const use = (): boolean => {
      const found = this.#find(name, scope);
      if (found === undefined) return false;
      found.uses += 1;
      if (found.scope !== scope) found.isCaptured = true;
      return true;
    };
    // A function can use what is only set after it.
    if (!use()) this.#later.push(use);
  }

  #set(name: Tree, target: Tree, value: Tree | null, scope: Scope): void {
    const found = this.#find(name.name, scope);
    if (found === undefined) {
      const variable: Variable = { name: name.name, scope, target, first: name, values: [value], isCaptured: false, isSetInside: false, uses: 0 };
      scope.variables.set(name.name, variable);
      this.#targets.get(target)?.names.push(variable);
      return;
    }
    found.values.push(value);
    if (found.scope !== scope) found.isCaptured = found.isSetInside = true;
    this.#targets.get(target)?.names.push(found);
  }

  /** The names in a pattern. `each` gets the names, and everything else in it is looked at as usual. */
  #names(target: Tree, scope: Scope, each: (name: Tree) => void): void {
    switch (target.type) {
      case 'Identifier': return each(target);
      case 'ObjectPattern': return target.properties.forEach((property: Tree) => {
        if (property.type === 'ObjectProperty') {
          if (property.computed) this.#look(property.key, scope);
          this.#names(property.value, scope, each);
        } else this.#names(property, scope, each);
      });
      case 'ArrayPattern': return target.elements.forEach((element: Tree | null) => element && this.#names(element, scope, each));
      case 'RestElement': return target.argument && this.#names(target.argument, scope, each);
      case 'AssignmentPattern': this.#look(target.right, scope); return this.#names(target.left, scope, each);
      default: return this.#look(target, scope);
    }
  }

  #aim(target: Tree, value: Tree | null, scope: Scope, canDeclare: boolean): void {
    const isSimple = (node: Tree | null): boolean => node === null || node.type === 'Identifier' || (node.type === 'ObjectPattern' && node.properties.every((each: Tree) => isSimple(each.type === 'ObjectProperty' ? each.value : each)))
      || (node.type === 'ArrayPattern' && node.elements.every(isSimple)) || (node.type === 'RestElement' && isSimple(node.argument)) || (node.type === 'AssignmentPattern' && isSimple(node.left));
    this.#targets.set(target, { names: [], canDeclare: canDeclare && isSimple(target) });
    this.#names(target, scope, (name) => this.#set(name, target, target === name ? value : null, scope));
  }

  #look(node: Tree, scope: Scope, isStatement = false): void {
    if (isFunction(node)) {
      if (node.computed) this.#look(node.key, scope);
      const inner = this.#scope(node, scope);
      const declare = (name: Tree): void => void inner.variables.set(name.name, { name: name.name, scope: inner, target: null, first: null, values: [], isCaptured: false, isSetInside: false, uses: 0 });
      (node.params ?? []).forEach((each: Tree) => this.#names(each, inner, declare));
      if (node.body) this.#look(node.body, inner);
      return;
    }
    switch (node.type) {
      case 'Identifier': return this.#use(node.name, scope);
      case 'ExpressionStatement': return this.#look(node.expression, scope, true);
      case 'ExportNamedDeclaration': case 'ExportDefaultDeclaration':
        if (node.declaration) this.#look(node.declaration, scope, node.type === 'ExportNamedDeclaration');
        else if (!node.source) node.specifiers.forEach((each: Tree) => this.#use(each.local.name, scope));
        return;
      case 'ImportDeclaration':
        for (const { local } of node.specifiers) scope.variables.set(local.name, { name: local.name, scope, target: null, first: null, values: [], isCaptured: false, isSetInside: false, uses: 0 });
        return;
      case 'AssignmentExpression': {
        const isOwn = node.operator === '=';
        if (isOwn || node.left.type !== 'Identifier') this.#aim(node.left, isOwn ? node.right : null, scope, isStatement && isOwn);
        else {
          // `count += 1` keeps its kind, and `other ?= x` may not.
          const found = this.#find(node.left.name, scope);
          if (/^(?:\?|or|and|\|\||&&)=$/.test(node.operator)) found?.values.push(node.right);
          this.#use(node.left.name, scope);
        }
        return this.#look(node.right, scope);
      }
      case 'For':
        this.#look(node.source, scope);
        for (const name of [node.name, node.index]) if (name) this.#aim(name, null, scope, true);
        for (const each of [node.step, node.guard, node.body]) if (each) this.#look(each, scope);
        return;
      case 'CatchClause': {
        const { param, body } = node;
        const found: Variable[] = [];
        if (param) this.#names(param, scope, (name) => { this.#set(name, node, null, scope); found.push(this.#find(name.name, scope)!); });
        const before = found.map(({ uses }) => uses);
        this.#look(body, scope);
        // It is only a variable of the function if it is used behind the `catch`, too.
        found.forEach((each, index) => { each.uses = before[index]!; });
        return;
      }
      case 'MemberExpression': case 'OptionalMemberExpression':
        this.#look(node.object, scope);
        return node.computed ? this.#look(node.property, scope) : undefined;
      case 'ObjectProperty': case 'ClassPrototypeProperty': case 'ClassProperty':
        if (node.computed) this.#look(node.key, scope);
        return node.value && this.#look(node.value, scope);
      case 'ClassDeclaration': case 'ClassExpression':
        if (node.id?.type === 'Identifier') this.#set(node.id, node, null, scope);
        if (node.superClass) this.#look(node.superClass, scope);
        this.declared.add(node);
        return node.body.body.forEach((each: Tree) => this.#look(each, scope));
      case 'MetaProperty': return;
      default: return below(node).forEach((each) => this.#look(each, scope));
    }
  }
}

// Writing

const OPERATORS: Readonly<Record<string, string>> = { is: '===', '==': '===', isnt: '!==', '!=': '!==', and: '&&', or: '||', '?': '??' };
const RESERVED = /^(?:default|class|new|delete|in|of|if|else|for|while|do|switch|case|return|this|super|typeof|null|true|false|function|var|void|with|const|let|enum|export|import|try|catch|finally|throw|break|continue|extends|instanceof|yield|await|static|package|private|protected|public|interface|implements|debugger|eval|arguments)$/;

class Writer {
  readonly #source: string;
  readonly #docs: readonly Doc[];
  /** Where the comments start that have been written before a value. */
  readonly #casts = new Set<number>();
  readonly #variables: Variables;
  readonly #isScript: (js: string) => boolean;
  /** Names of parameters, which `@x` beside `x` can't have. */
  #taken: ReadonlySet<string> = new Set();
  /** What has to come before and after the statement that is written. */
  #before: Part[] = [];
  #after: Part[] = [];
  #count = 0;
  /** The method that `super()` calls the parent's one of. */
  #method: { readonly key: Part; readonly isConstructor: boolean; readonly className: string | null } | null = null;

  constructor(source: string, tree: Tree, isScript: (js: string) => boolean) {
    this.#source = source;
    this.#isScript = isScript;
    this.#docs = docsOf(tree.comments, source);
    this.#variables = new Variables(tree.program, (node) => this.#docs.some(({ range }) => this.#isBefore(range[1], node.range[0])));
  }

  #isBefore(end: number, start: number): boolean { return end <= start && /^\s*@?$/.test(this.#source.slice(end, start)); }

  program(node: Tree): Part { return [this.#declare(node), this.#block(node.body, NONE, 0, node.range[1])]; }

  // Pieces

  #word(at: number, word: string, isCopy = false): Word { return { at, word, isCopy }; }
  /** `::` stands for a name that isn't written out. */
  #name(node: Tree, isCopy = false): Part { return this.#source.startsWith(node.name, node.range[0]) ? this.#word(node.range[0], node.name, isCopy) : node.name; }
  /** The code as it is, for what is written the same way. */
  #same(node: Tree): Part { return this.#word(node.range[0], this.#source.slice(...node.range)); }
  #whole(node: Tree, inside: Part): Whole { return { from: node.range[0], to: node.range[1], inside }; }
  #temporary(): string { return `__tri${(this.#count += 1)}`; }
  #list(parts: readonly Part[], between = ', '): Part { return parts.map((each, index) => (index === 0 ? each : [between, each])); }

  /** Comments with types or explanations. */
  #docsIn(from: number, to: number): Part {
    return this.#docs.filter(({ range }) => range[0] >= from && range[1] <= to).map(({ lines }) => ['/**', this.#list(lines, '\n'), '*/ ']);
  }

  #declare(node: Tree): Part {
    const names = this.#variables.loose(node);
    const write = (list: readonly Variable[]): Part => (list.length === 0 ? '' : ['var ', this.#list(list.map(({ first }) => this.#name(first!, true))), ';\n']);
    return [write(names.filter(({ isSetInside }) => !isSetInside)), names.filter(({ isSetInside }) => isSetInside).map((each) => ['/** @type {any} */ ', write([each])])];
  }

  // Statements

  #block(statements: readonly Tree[], sink: Sink, from: number, to: number): Part {
    let end = from;
    return [statements.map((each, index) => {
      const docs = this.#docsIn(end, each.range[0]);
      end = each.range[1];
      return this.#statement(each, index === statements.length - 1 ? sink : NONE, docs);
    }), this.#docsIn(end, to)];
  }

  #body(node: Tree | null, sink: Sink): Part {
    if (node === null) return ['{', this.#drain('undefined', sink), '}'];
    const statements: readonly Tree[] = node.type === 'BlockStatement' ? node.body : [node];
    return ['{\n', statements.length === 0 && sink.kind !== 'return' ? this.#drain('undefined', sink) : this.#block(statements, sink, ...node.range), '}'];
  }

  #drain(value: Part, sink: Sink): Part {
    return sink.kind === 'none' ? (value === 'undefined' ? '' : [value, ';']) : sink.kind === 'return' ? ['return ', value, ';'] : sink.kind === 'set' ? [sink.name, ' = ', value, ';'] : [sink.name, '.push(', value, ');'];
  }

  #statement(node: Tree, sink: Sink, docs: Part = ''): Part {
    const outer = [this.#before, this.#after] as const;
    [this.#before, this.#after] = [[], []];
    const written = this.#plain(node, sink, (docs as readonly Part[]).length > 0);
    const all = [this.#before, docs, written, this.#after.length > 0 ? ['\n', this.#after] : '', '\n'];
    [this.#before, this.#after] = outer;
    return all;
  }

  #plain(node: Tree, sink: Sink, hasDocs = false): Part {
    switch (node.type) {
      case 'ExpressionStatement': return this.#plain(node.expression, sink, hasDocs);
      case 'AssignmentExpression': {
        // A comment with a type only counts if the assignment is a statement, without parentheses.
        if (!this.#variables.declared.has(node.left)) {
          if (node.left.type === 'ObjectPattern' || (sink.kind !== 'none' && !hasDocs)) break;
          return [this.#whole(node, this.#expression(node)), ';', sink.kind === 'none' ? '' : this.#drain(this.#copy(node.left), sink)];
        }
        const name = node.left.type === 'Identifier' && sink.kind !== 'none' ? this.#drain(this.#name(node.left, true), sink) : '';
        return ['var ', this.#whole(node, [this.#target(node.left), ' = ', this.#value(node.right)]), ';', name];
      }
      case 'ClassDeclaration': return [this.#class(node), sink.kind === 'none' || node.id?.type !== 'Identifier' ? '' : this.#drain(this.#name(node.id, true), sink)];
      case 'ConditionalExpression': return sink.kind === 'none' ? this.#if(node, sink) : isBlock(node) ? '' : this.#if(node, sink);
      case 'IfStatement': return this.#if(node, sink);
      case 'For': case 'WhileStatement': {
        if (sink.kind === 'none') return this.#loop(node, sink);
        const name = this.#temporary();
        return [`var ${name} = [];\n`, this.#loop(node, { kind: 'push', name }), '\n', this.#drain(name, sink)];
      }
      case 'SwitchStatement': return this.#switch(node, sink);
      case 'TryStatement': return this.#try(node, sink);
      case 'BlockStatement': return this.#body(node, sink);
      case 'ReturnStatement': case 'ThrowStatement': {
        const word = node.type === 'ReturnStatement' ? 'return' : 'throw';
        return this.#whole(node, [word, node.argument ? [' ', this.#value(node.argument)] : word === 'throw' ? ' 0' : '', ';']);
      }
      case 'BreakStatement': case 'ContinueStatement': return [node.type === 'BreakStatement' ? 'break' : 'continue', ';'];
      case 'DebuggerStatement': return 'debugger;';
      case 'ImportDeclaration': return this.#import(node);
      case 'ExportNamedDeclaration': case 'ExportDefaultDeclaration': case 'ExportAllDeclaration': return this.#export(node);
      case 'PassthroughLiteral': if (sink.kind === 'none' && this.#isScript(node.value)) return [this.#passthrough(node), ';']; break;
      case 'LogicalExpression': {
        // `x or return`
        if (!isJump(node.right)) break;
        const test = this.#operand(node.left);
        return ['if (', node.operator === '?' ? [test, ' == null'] : node.operator === 'or' || node.operator === '||' ? ['!', test] : test, ') {', this.#plain(node.right, NONE), '}'];
      }
    }
    // `return ({ x } = y)` would leave out what comes after it.
    const value = this.#value(node);
    if (this.#after.length > 0) return [value, ';'];
    return this.#drain(sink.kind === 'none' && /^(?:ObjectExpression|FunctionExpression|ClassExpression|TemplateLiteral)$/.test(node.type) ? ['(', value, ')'] : value, sink);
  }

  #test(node: Tree, isTurned: boolean): Part { return isTurned ? ['(!', this.#operand(node), ')'] : ['(', this.#value(node), ')']; }

  #if(node: Tree, sink: Sink): Part {
    const { test, consequent, alternate, inverted } = node;
    const other = alternate?.type === 'IfStatement' || alternate?.type === 'ConditionalExpression' ? [' else ', this.#if(alternate, sink)] : alternate || (sink.kind !== 'none' && sink.kind !== 'return') ? [' else ', this.#body(alternate, sink)] : '';
    return ['if ', this.#test(test, inverted), ' ', this.#body(consequent, sink), other];
  }

  #loop(node: Tree, sink: Sink): Part {
    const { body, guard, step } = node;
    const inside = (more: Part = ''): Part => ['{\n', more, guard ? ['if (', this.#value(guard), ') '] : '', this.#body(body, sink), '\n}'];
    if (node.type === 'WhileStatement') return ['while ', node.loop ? '(true)' : this.#test(node.test, node.inverted), ' ', inside()];
    const { name, index, source, style } = node;
    const isDeclared = (target: Tree): Part => (this.#variables.declared.has(target) ? 'var ' : '');
    const steps = step ? [this.#operand(step), ';\n'] : '';
    const each = name ? [isDeclared(name), this.#target(name)] : ['var ', this.#temporary()];
    if (style === 'of') {
      const value = name ? [isDeclared(name), name.type === 'Identifier' || isDeclared(name) !== '' ? [this.#target(name), ' = __triValue(', this.#copy(source), ');\n'] : ['(', this.#target(name), ' = __triValue(', this.#copy(source), '));\n']] : '';
      return ['for (', index ? [isDeclared(index), this.#target(index)] : each, ' in ', this.#value(source), ') ', inside(value)];
    }
    const list = style === 'from' ? this.#value(source) : source.type === 'Range' ? this.#value(source) : ['__triEach(/*each*/ ', this.#value(source), ')'];
    const count = index ? [isDeclared(index), this.#target(index), ' = 0;\n'] : '';
    return [count, steps, node.await ? 'for await (' : 'for (', each, ' of ', list, ') ', inside()];
  }

  /** The same expression once more, for its type. */
  #copy(node: Tree): Part {
    const strip = (part: Part): Part => (typeof part === 'string' ? part : 'word' in part ? { ...part, isCopy: true } : 'inside' in part ? strip(part.inside) : part.map(strip));
    const outer = [this.#before, this.#after] as const;
    [this.#before, this.#after] = [[], []];
    const copy = strip(this.#operand(node));
    [this.#before, this.#after] = outer;
    return copy;
  }

  #switch(node: Tree, sink: Sink): Part {
    const { discriminant } = node;
    // `when 1, 2` are two cases here, and only the last has the block.
    const groups: { tests: Tree[]; body: readonly Tree[]; from: number; to: number }[] = [];
    let tests: Tree[] = [];
    for (const each of node.cases as Tree[]) {
      if (each.test) tests.push(each.test);
      if (each.test && !each.trailing) continue;
      groups.push({ tests, body: each.consequent, from: tests.at(-1)?.range[1] ?? each.range[0], to: each.range[1] });
      tests = [];
    }
    const write = ({ body, from, to }: (typeof groups)[number]): Part => (body.length === 0 && sink.kind !== 'return' ? this.#drain('undefined', sink) : this.#block(body, sink, from, to));
    if (discriminant) {
      return ['switch (', this.#value(discriminant), ') {\n', groups.map((group) => [group.tests.length === 0 ? 'default: ' : group.tests.map((test) => ['case ', this.#value(test), ': ']), '{\n', write(group), group.body.some(isJump) ? '' : 'break;', '}\n']), '}'];
    }
    return groups.map((group, index) => [index === 0 ? '' : ' else ', group.tests.length === 0 ? (index === 0 ? 'if (true) ' : '') : ['if (', this.#list(group.tests.map((test) => this.#operand(test)), ' || '), ') '], '{\n', write(group), '}']);
  }

  #try(node: Tree, sink: Sink): Part {
    const { block, handler, finalizer } = node;
    const caught = handler?.param ? [' (', this.#target(handler.param), ')'] : '';
    return ['try ', this.#body(block, sink), handler || !finalizer ? [' catch', caught, ' ', handler ? this.#body(handler.body, sink) : '{}'] : '', finalizer ? [' finally ', this.#body(finalizer, NONE)] : ''];
  }

  #import(node: Tree): Part {
    const specifiers = node.specifiers as Tree[];
    const main = specifiers.filter(({ type }) => type === 'ImportDefaultSpecifier').map(({ local }) => this.#name(local));
    const all = specifiers.filter(({ type }) => type === 'ImportNamespaceSpecifier').map(({ local }) => ['* as ', this.#name(local)]);
    const named = specifiers.filter(({ type }) => type === 'ImportSpecifier').map((each) => this.#specifier(each, each.imported, each.local));
    const hasBraces = named.length > 0 || /^import\s*(?:[\w$]+\s*,\s*)?\{/.test(this.#source.slice(...node.range));
    const from = specifiers.length > 0 || hasBraces ? [this.#list([...main, ...all, ...(hasBraces ? [['{ ', this.#list(named), ' }']] : [])]), ' from '] : '';
    return this.#whole(node, ['import ', from, this.#same(node.source), ';']);
  }

  #specifier(node: Tree, from: Tree, to: Tree): Part {
    return this.#whole(node, from.range[0] === to.range[0] ? this.#name(from) : [this.#name(from), ' as ', this.#name(to)]);
  }

  #export(node: Tree): Part {
    if (node.type === 'ExportAllDeclaration') return this.#whole(node, ['export * ', node.exported ? ['as ', this.#name(node.exported), ' '] : '', 'from ', this.#same(node.source), ';']);
    const { declaration } = node;
    if (node.type === 'ExportDefaultDeclaration') return ['export default ', isClass(declaration) ? this.#class(declaration) : [this.#value(declaration), ';']];
    if (!declaration) return this.#whole(node, ['export { ', this.#list(node.specifiers.map((each: Tree) => this.#specifier(each, each.local, each.exported))), ' }', node.source ? [' from ', this.#same(node.source)] : '', ';']);
    if (isClass(declaration)) return ['export ', this.#class(declaration)];
    if (this.#variables.declared.has(declaration.left)) return ['export ', this.#plain(declaration, NONE)];
    return [this.#value(declaration), '; export { ', this.#name(declaration.left, true), ' };'];
  }

  #passthrough(node: Tree): Part {
    const at = this.#source.indexOf(node.value, node.range[0]);
    return at < 0 || at > node.range[1] ? node.value : this.#word(at, node.value);
  }

  // Targets of assignments, and parameters

  /** What can't be a part of a pattern is set in statements after it, which come from `aside`. */
  #target(node: Tree, isParameter = false, aside = this.#after): Part {
    switch (node.type) {
      case 'Identifier': return this.#name(node);
      case 'MemberExpression': case 'OptionalMemberExpression': {
        if (!isParameter) return this.#whole(node, this.#member(node, true));
        const { name } = node.property;
        let own: string = RESERVED.test(name) ? `_${name}` : name;
        while (this.#taken.has(own)) own = `_${own}`;
        aside.push([this.#docsBefore(node), this.#whole(node, [this.#member(node, true), ' = ', own]), ';\n']);
        return own === name ? this.#name(node.property, true) : own;
      }
      case 'AssignmentPattern': {
        const { left, right } = node;
        // `({ a, b = 1 } = {}) ->` would only know `b`.
        const isOpen = isParameter && left.type === 'ObjectPattern' && right.type === 'ObjectExpression' && right.properties.length === 0 && left.properties.some(({ value }: Tree) => value?.type !== 'AssignmentPattern');
        return this.#whole(node, [this.#target(left, isParameter, aside), ' = ', isOpen ? '/** @type {any} */ ({})' : this.#value(right)]);
      }
      case 'RestElement': return ['...', this.#target(node.argument, isParameter, aside)];
      case 'ObjectPattern': return this.#whole(node, ['{ ', this.#list(node.properties.map((each: Tree) => {
        if (each.type !== 'ObjectProperty') return this.#target(each, isParameter, aside);
        const { key, value } = each;
        if (!each.shorthand) return [this.#key(each), ': ', this.#target(value, isParameter, aside)];
        // `{ @x }` and `{ @x = 1 }`
        const left = value.type === 'AssignmentPattern' ? value.left : value;
        return left.type === 'Identifier' ? this.#target(value, isParameter, aside) : [this.#name(key.type === 'Identifier' ? key : left.property, true), ': ', this.#target(value, isParameter, aside)];
      })), ' }']);
      case 'ArrayPattern': {
        const elements = node.elements as (Tree | null)[];
        const at = elements.findIndex((each) => each?.type === 'RestElement');
        if (at < 0 || (at === elements.length - 1 && elements[at]!.argument)) return this.#whole(node, ['[', this.#list(elements.map((each) => (each === null ? '' : this.#target(each, isParameter, aside)))), ']']);
        // CoffeeScript also takes names after `rest...`.
        const rest = this.#temporary();
        const isDeclared = isParameter || this.#variables.declared.has(node);
        if (!isDeclared) this.#before.push(`var ${rest};\n`);
        aside.push(elements.slice(at).map((each, index) => {
          if (each === null || (index === 0 && !each.argument)) return '';
          return [isDeclared ? 'var ' : '(', this.#target(index === 0 ? each.argument : each.type === 'AssignmentPattern' ? each.left : each), ` = ${rest}${index === 0 ? '' : '[0]'}`, isDeclared ? ';\n' : ');\n'];
        }));
        return this.#whole(node, ['[', elements.slice(0, at).map((each) => [each === null ? '' : this.#target(each, isParameter, aside), ', ']), `...${rest}]`]);
      }
      default: return this.#value(node);
    }
  }

  #docsBefore(node: Tree): Part {
    const found = this.#docs.findLast(({ range }) => this.#isBefore(range[1], node.range[0]));
    return found === undefined ? '' : this.#docsIn(...found.range);
  }

  /** `label = ###* @type {Label} ### @scene.find 'Coins'` says what a value is. What begins a line is about the line. */
  #castBefore(node: Tree): Part | null {
    const found = this.#docs.find(({ range }) => !this.#casts.has(range[0]) && this.#isBefore(range[1], node.range[0]));
    if (found === undefined || this.#source.slice(this.#source.lastIndexOf('\n', found.range[0]) + 1, found.range[0]).trim() === '') return null;
    this.#casts.add(found.range[0]);
    return this.#docsIn(...found.range);
  }

  #function(node: Tree, typeOf: ((index: number) => string) | null = null): { readonly parameters: Part; readonly body: Part } {
    const outer = this.#method;
    if (node.type === 'FunctionExpression') this.#method = null;
    const aside: Part[] = [];
    const parameters = (node.params ?? []) as Tree[];
    this.#taken = new Set(parameters.map((each) => (each.type === 'AssignmentPattern' ? each.left : each)).filter(({ type }) => type === 'Identifier').map(({ name }) => name as string));
    const rest = parameters.findIndex(({ type }) => type === 'RestElement');
    const written = parameters.slice(0, rest < 0 ? undefined : rest + 1).map((each, index) => {
      if (each.type === 'RestElement') return each.argument ? this.#target(each, true, aside) : `...${this.#temporary()}`;
      const own = this.#docsBefore(each);
      const type = own === '' && typeOf !== null ? typeOf(index) : '';
      return [own, type, this.#target(each, true, aside)];
    });
    // Those after `rest...` can't be written as parameters.
    for (const each of rest < 0 ? [] : parameters.slice(rest + 1)) aside.push(['var ', this.#target(each.type === 'AssignmentPattern' ? each.left : each, true, aside), ' = /** @type {any} */ (null);\n']);
    const isConstructor = node.kind === 'constructor';
    const body = ['{\n', this.#declare(node), isConstructor ? '' : aside, this.#block(node.body?.body ?? [], isConstructor || node.generator ? NONE : RETURN, (node.body ?? node).range[0], node.range[1]), isConstructor ? aside : '', '}'];
    this.#method = outer;
    return { parameters: ['(', this.#list(written), ')'], body };
  }

  // Classes

  #class(node: Tree): Part {
    const { id, superClass, body } = node;
    const outer = this.#method;
    const base = superClass ? this.#source.slice(...superClass.range) : '';
    const isNamed = id?.type === 'Identifier';
    let end = body.range[0];
    const members = (body.body as Tree[]).map((each) => {
      const docs = this.#docsIn(end, each.range[0]);
      end = each.range[1];
      return ['\n', this.#memberOf(each, docs, /^[\w$.]+$/.test(base) ? base : null, isNamed ? id.name : null)];
    });
    this.#method = outer;
    return this.#whole(node, ['class ', isNamed ? this.#name(id) : '', superClass ? [' extends ', this.#operand(superClass)] : '', ' {', members, '\n}']);
  }

  #memberOf(node: Tree, docs: Part, base: string | null, own: string | null): Part {
    const { key, value } = node;
    if (node.type === 'ClassMethod') {
      const isConstructor = node.kind === 'constructor';
      const name = this.#key(node);
      this.#method = { key: node.computed || key.type !== 'Identifier' ? ['[', this.#copy(key), ']'] : ['.', key.name], isConstructor, className: node.static ? null : own };
      // Parameters of a hook have the types that the hook says, unless a comment gives others.
      const typeOf = docs !== '' && (docs as Part[]).length > 0 || base === null || node.static || node.computed || isConstructor || key.type !== 'Identifier' ? null : (index: number) => `/** @type {__TriParameter<typeof ${base}, '${key.name}', '${index}'>} */ `;
      const { parameters, body } = this.#function(node, typeOf);
      return [docs, node.static ? 'static ' : '', node.async ? 'async ' : '', node.generator ? '*' : '', name, parameters, ' ', body];
    }
    if (node.type === 'ClassPrototypeProperty' || node.type === 'ClassProperty') {
      if (key.name?.includes(MARK)) return [node.static ? 'static ' : '', this.#name(key), ';'];
      const isExposed = node.static && key.name === 'exposed' && own !== null && (value.type === 'ArrayExpression' || value.type === 'ObjectExpression');
      const written = isExposed ? [`/** @satisfies {__Tri${value.type === 'ArrayExpression' ? 'Names' : 'Options'}<${own}>} */ (`, this.#value(value), ')'] : this.#value(value);
      return [docs, isExposed ? '/** @type {__TriExposed} */ ' : '', node.static ? 'static ' : '', this.#key(node), ' = ', written, ';'];
    }
    // A name alone in the body of a class is one that is being typed.
    if (node.type === 'ExpressionStatement' && node.expression.type === 'Identifier' && node.expression.name.includes(MARK)) return [this.#name(node.expression), ';'];
    if (node.type === 'ExpressionStatement' && node.expression.type === 'AssignmentExpression' && this.#variables.declared.has(node.expression.left)) {
      this.#before.push(this.#statement(node, NONE, docs));
      return '';
    }
    return ['static {', this.#statement(node, NONE, docs), '}'];
  }

  /** The name of a member or property. */
  #key(node: Tree): Part {
    const { key } = node;
    if (key.type === 'TemplateLiteral' || node.computed) return ['[', this.#value(key), ']'];
    return key.type === 'Identifier' ? this.#name(key) : this.#same(key);
  }

  // Expressions

  /** For places where a function or an object needs parentheses. */
  #operand(node: Tree): Part {
    const value = this.#value(node);
    return isFunction(node) || /^(?:ObjectExpression|ClassExpression|ClassDeclaration|NumericLiteral)$/.test(node.type) ? ['(', value, ')'] : value;
  }

  #value(node: Tree): Part {
    const cast = this.#castBefore(node);
    if (cast !== null) return [cast, '(', this.#value(node), ')'];
    // The value of a block is found before the statement that it is in.
    if (isBlock(node) || isJump(node)) return this.#early(node);
    if (node.type === 'ConditionalExpression' && (node.consequent?.type === 'BlockStatement' || node.alternate?.type === 'BlockStatement' || [node.consequent, node.alternate].some((each) => each && (isBlock(each) || isJump(each))))) return this.#early(node);
    if (node.type === 'LogicalExpression' && isJump(node.right)) return this.#value(node.left);
    const inside = this.#expression(node);
    const isAtom = isFunction(node) || isClass(node) || /^(?:Identifier|.*Literal|ThisExpression|Super|Import|MetaProperty|(?:Optional)?(?:Member|Call)Expression|NewExpression|ArrayExpression|ObjectExpression|TaggedTemplateExpression|Range|SpreadElement|RestElement)$/.test(node.type);
    // Every expression has its own parentheses, so the order of operators needs no thought.
    return isAtom ? this.#whole(node, inside) : ['(', this.#whole(node, inside), ')'];
  }

  #early(node: Tree): Part {
    const name = this.#temporary();
    this.#before.push([`var ${name};\n`, this.#statement(node, isJump(node) ? NONE : { kind: 'set', name })]);
    return this.#whole(node, name);
  }

  #arguments(node: Tree): Part { return ['(', this.#list(node.arguments.map((each: Tree) => this.#value(each))), ')']; }

  #member(node: Tree, isTarget = false): Part {
    const { object, property } = node;
    const dot = node.optional && !isTarget ? '?.' : '';
    // `list[1..2]`
    if (property.type === 'Range') return [this.#operand(object), dot || '.', 'slice(', this.#list([property.from, property.to].filter(Boolean).map((each: Tree) => this.#value(each))), ')'];
    if (node.computed) return [this.#operand(object), dot, '[', this.#value(property), ']'];
    return [this.#operand(object), dot || '.', this.#name(property)];
  }

  #expression(node: Tree): Part {
    // `@constructor.count` is the usual way to what belongs to the class.
    if (node.type === 'MemberExpression' && node.object.type === 'ThisExpression' && node.property.name === 'constructor' && this.#method?.className) return [`(/** @type {typeof ${this.#method.className}} */ (`, this.#member(node), '))'];
    switch (node.type) {
      case 'Identifier': return this.#name(node);
      case 'ThisExpression': return node.shorthand ? 'this' : this.#same(node);
      case 'Super': return 'super';
      case 'Import': return 'import';
      case 'MetaProperty': return [node.meta.name, '.', node.property.name];
      case 'NumericLiteral': case 'NullLiteral': case 'BigIntLiteral': case 'UndefinedLiteral': return this.#same(node);
      case 'BooleanLiteral': return String(node.value);
      case 'StringLiteral': {
        const text = this.#source.slice(...node.range);
        return /^(['"])[^\n]*\1$/.test(text) && !text.startsWith('"""') && !text.startsWith("'''") ? this.#same(node) : JSON.stringify(node.value ?? '');
      }
      case 'TemplateLiteral': {
        if (node.expressions.length > 0) return this.#template(node);
        return JSON.stringify(node.quasis.map((each: Tree) => each.value?.raw ?? '').join(''));
      }
      case 'TaggedTemplateExpression': return [this.#operand(node.tag), node.quasi.type === 'TemplateLiteral' ? this.#template(node.quasi) : ['(', this.#value(node.quasi), ')']];
      case 'RegExpLiteral': { const text = this.#source.slice(...node.range); return text.startsWith('///') || text.includes('\n') ? "/ /" : this.#same(node); }
      case 'InterpolatedRegExpLiteral': return ['new RegExp(', this.#value(node.interpolatedPattern), ')'];
      case 'PassthroughLiteral': return this.#isScript(`(${node.value})`) ? ['(', this.#passthrough(node), ')'] : '/** @type {any} */ (null)';
      case 'MemberExpression': case 'OptionalMemberExpression': return this.#member(node);
      case 'CallExpression': case 'OptionalCallExpression': case 'NewExpression': return this.#call(node);
      case 'ArrayExpression': return ['[', this.#list(node.elements.map((each: Tree | null) => (each === null ? 'undefined' : this.#value(each)))), ']'];
      case 'Range': return ['__triRange(', this.#list([node.from, node.to].filter(Boolean).map((each: Tree) => this.#value(each))), ')'];
      case 'SpreadElement': case 'RestElement': return ['...', this.#operand(node.argument)];
      case 'ObjectExpression': return this.#object(node);
      case 'FunctionExpression': { const { parameters, body } = this.#function(node); return [node.async ? 'async ' : '', node.generator ? 'function* ' : 'function ', parameters, ' ', body]; }
      case 'ArrowFunctionExpression': { const { parameters, body } = this.#function(node); return [node.async ? 'async ' : '', parameters, ' => ', body]; }
      case 'ClassExpression': case 'ClassDeclaration': return this.#class(node);
      case 'SequenceExpression': return this.#list(node.expressions.map((each: Tree) => this.#operand(each)));
      case 'ConditionalExpression': return [node.inverted ? ['!', this.#operand(node.test)] : this.#operand(node.test), ' ? ', this.#operand(node.consequent), ' : ', node.alternate ? this.#operand(node.alternate) : 'undefined'];
      case 'AwaitExpression': return ['await ', this.#operand(node.argument)];
      case 'YieldExpression': return [node.delegate ? 'yield* ' : 'yield ', node.argument ? this.#operand(node.argument) : ''];
      case 'UpdateExpression': return node.prefix ? [node.operator, this.#target(node.argument)] : [this.#target(node.argument), node.operator];
      case 'UnaryExpression': return this.#unary(node);
      case 'LogicalExpression': return [this.#operand(node.left), ` ${OPERATORS[node.operator] ?? node.operator} `, this.#operand(node.right)];
      case 'BinaryExpression': return this.#binary(node.operator, node.left, node.right);
      case 'ChainedComparison': return this.#list(node.operators.map((operator: string, index: number) => ['(', this.#binary(operator, node.operands[index], node.operands[index + 1]), ')']), ' && ');
      case 'AssignmentExpression': return this.#assignment(node);
      default: {
        // Nothing is known about it, but what is in it is still looked at.
        const inside = below(node).filter(({ type }) => type !== 'TemplateElement');
        return ['/** @type {any} */ ([', this.#list(inside.map((each) => this.#value(each))), '])'];
      }
    }
  }

  #template(node: Tree): Part {
    const plain = (raw: string): string => raw.replace(/\\[\s\S]|`|\$\{/g, (found) => (found.startsWith('\\') ? found : `\\${found}`));
    // Texts and code don't take turns if the code is at the start, or if two are side by side.
    const parts = [...node.quasis, ...node.expressions].sort((a: Tree, b: Tree) => a.range[0] - b.range[0]);
    return ['`', parts.map((each) => (each.type === 'TemplateElement' ? plain(each.value?.raw ?? '') : each.type === 'EmptyInterpolation' ? '' : ['${', this.#value(each), '}'])), '`'];
  }

  #object(node: Tree): Part {
    let end = node.range[0];
    return ['{ ', this.#list((node.properties as Tree[]).map((each) => {
      const docs = this.#docsIn(end, each.range[0]);
      end = each.range[1];
      if (each.type !== 'ObjectProperty') return this.#value(each);
      const { key, value } = each;
      // A name that is being typed may be one that belongs in this object.
      if (key.name?.includes(MARK) && !each.computed) return [this.#name(key)];
      if (!each.shorthand) return this.#whole(each, [docs, this.#key(each), ': ', this.#value(value)]);
      if (value.type === 'Identifier') return this.#name(value);
      // `{ @x }`
      return this.#whole(each, [value.property ? this.#name(value.property, true) : ['[', this.#copy(value), ']'], ': ', this.#value(value)]);
    })), ' }'];
  }

  #call(node: Tree): Part {
    const { callee } = node;
    if (node.type === 'NewExpression') return ['new ', callee.type === 'Identifier' || callee.type === 'ThisExpression' ? this.#value(callee) : ['(', this.#value(callee), ')'], this.#arguments(node)];
    if (callee.type === 'Super' && this.#method !== null && !this.#method.isConstructor) return ['super', this.#method.key, this.#arguments(node)];
    return [this.#operand(callee), node.optional ? '?.' : '', this.#arguments(node)];
  }

  #unary(node: Tree): Part {
    const { operator, argument } = node;
    if (operator === '?') return [this.#operand(argument), ' != null'];
    if (operator !== 'do') return [operator === 'not' ? '!' : /^\w/.test(operator) ? `${operator} ` : operator, this.#operand(argument)];
    // `do (x) -> …` calls the function with the `x` around it.
    const call = argument.type === 'AssignmentExpression' ? argument.right : argument;
    const given = isFunction(call) ? (call.params as Tree[]).map((each) => (each.type === 'AssignmentPattern' ? this.#copy(each.right) : each.type === 'Identifier' ? this.#name(each, true) : 'undefined')) : [];
    return [this.#operand(argument), '(', this.#list(given), ')'];
  }

  #binary(operator: string, left: Tree, right: Tree): Part {
    const isNot = operator.startsWith('not ');
    const plain = isNot ? operator.slice(4) : operator;
    const turn = isNot ? '!' : '';
    if (plain === 'in') return [turn, '__triIn(', this.#value(left), ', /*in*/ ', this.#value(right), ')'];
    const [a, b] = [this.#operand(left), this.#operand(right)];
    if (plain === 'of') return [turn, '(', a, ' in ', b, ')'];
    if (plain === 'instanceof') return [turn, '(', a, ' instanceof ', b, ')'];
    if (plain === '//') return ['Math.floor(', a, ' / ', b, ')'];
    if (plain === '%%') return ['__triModulo(', a, ', ', b, ')'];
    return [a, ` ${OPERATORS[plain] ?? plain} `, b];
  }

  #assignment(node: Tree): Part {
    const { left, right } = node;
    const operator = (node.operator as string).slice(0, -1);
    if (left.type === 'MemberExpression' && left.property.type === 'Range') return [this.#operand(left.object), ', ', this.#operand(left.property), ', ', this.#operand(right)];
    if (operator === '') return [this.#target(left), ' = ', this.#value(right)];
    if (operator === '//') return [this.#target(left), ' = Math.floor(', this.#copy(left), ' / ', this.#operand(right), ')'];
    if (operator === '%%') return [this.#target(left), ' = __triModulo(', this.#copy(left), ', ', this.#operand(right), ')'];
    // `@x ?= 1` also makes the property, which TypeScript only sees with a plain `=`.
    if (/^(?:\?|or|and|\|\||&&)$/.test(operator)) return [this.#target(left), ' = ', this.#copy(left), ` ${OPERATORS[operator] ?? operator} `, this.#operand(right)];
    return [this.#target(left), ` ${operator}= `, this.#value(right)];
  }
}

/** `isScript` says whether something is JavaScript without mistakes in its grammar, for code between backticks. */
export function shadowOf(tree: Tree, source: string, isScript: (js: string) => boolean): Shadow {
  let js = '';
  const pieces: Piece[] = [];
  const stretches: Stretch[] = [];
  const lay = (part: Part): void => {
    if (typeof part === 'string') js += part;
    else if ('word' in part) {
      pieces.push({ js: js.length, source: part.at, length: part.word.length, isCopy: part.isCopy });
      js += part.word;
    } else if ('inside' in part) {
      const start = js.length;
      lay(part.inside);
      stretches.push({ js: start, end: js.length, from: part.from, to: part.to });
    } else part.forEach(lay);
  };
  lay(new Writer(source, tree, isScript).program(tree.program));
  return { js, pieces, stretches };
}
