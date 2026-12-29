/**
 * Decides what the script editor says about something that TypeScript found. TypeScript knows types. Scripts in
 * JavaScript and CoffeeScript run without them, so for those
 *
 * - what can be understood as right gets no mark,
 * - what runs but looks wrong gets a warning,
 * - what certainly fails gets an error.
 *
 * Scripts in TypeScript keep its errors, since they are why someone writes in it. Only names in quotes that Incline
 * takes, such as `Input.down(keys[i])`, are followed to where they come from in all three.
 */
import ts from 'typescript-js';
import { isAsset } from './asset-kinds.ts';
import { isAdding, lastName, Project } from './facts.ts';
import type { Range } from './protocol.ts';
import { type Text, Values } from './values.ts';

/** What TypeScript says, with the place in its file. */
export interface Finding { readonly start: number; readonly length: number; readonly code: number; readonly message: string; /** Whether the code can't even be read. */ readonly isGrammar: boolean }
export interface Mark extends Range {
  readonly code: number;
  readonly message: string;
  readonly severity: 'error' | 'warning';
  /** The name that was probably meant, and where the wrong one is. */
  readonly correction?: Range & { readonly text: string };
}

// What the numbers of TypeScript's messages are about

/** One type that doesn't fit another. */
const FITS = new Set([2322, 2345, 2353, 2416, 2559, 2561, 2739, 2740, 2741, 2769, 2820]);
/** A member that something doesn't have. */
const MEMBERS = new Set([2339, 2551, 2568, 2570, 2576]);
/** A name that nothing has. */
const NAMES = new Set([2304, 2552, 2580, 2581, 2582, 2584, 2591, 2592, 2593, 18004]);
/** Calculating with something that is no number. */
const SUMS = new Set([2356, 2362, 2363, 2365]);
/** Comparing what can never be the same. */
const COMPARISONS = new Set([2367, 2678]);
/** Calling, making or going through something that isn't for that. */
const USES = new Set([2348, 2349, 2351, 2359, 2461, 2488, 2495, 2507, 2548, 2549, 2763, 2764, 2765, 2766, 6234]);
/** Also without types, the script can't be built, or stops here. */
const CERTAIN = new Set([
  1192, 2300, 2305, 2306, 2307, 2323, 2335, 2336, 2337, 2364, 2377, 2393, 2406, 2440, 2448, 2449, 2450, 2451, 2459, 2460, 2487, 2497, 2503, 2506, 2528, 2585, 2588, 2613, 2614, 2632, 2657, 2660, 2693, 2724, 2732, 2777, 2779, 2780, 2781, 2792,
  2803, 2806, 17004, 17009, 17011, 18010, 18013, 18014, 18016, 18019, 18041,
]);
/** All below 2000 are about the grammar, but these run. */
const HARMLESS = new Set([1117, 1238, 1239, 1240, 1241, 1270, 1271, 1329, 1345]);
/** What only matters to types, and what browsers have learned since the version of JavaScript that TypeScript is told. */
const QUIET = new Set([2350, 2376, 2401, 2403, 2447, 2510, 2550, 2556, 2583, 2589, 2590, 2683, 2790, 2794, 2810]);

const { SyntaxKind, TypeFlags } = ts;

/** The words of two names compared letter by letter: how many have to change. */
function distance(a: string, b: string): number {
  let [before, last] = [[] as number[], Array.from({ length: b.length + 1 }, (_none, index) => index)];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      // Two letters that changed places are one mistake.
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j]!, before[j - 2]! + 1);
    }
    [before, last] = [last, row];
  }
  return last[b.length]!;
}

/** The name that someone probably meant. */
export function meant(name: string, names: readonly string[]): string | null {
  const plain = name.toLowerCase();
  const most = name.length < 3 ? 0 : Math.max(1, Math.floor(name.length * 0.35));
  const near = names.map((each) => {
    const other = each.toLowerCase();
    const far = distance(plain, other);
    return { each, far: other.startsWith(plain) && (plain.length > 2 || far < 2) ? Math.min(far, most) : far };
  }).filter(({ far }) => far <= most).sort((a, b) => a.far - b.far);
  return near[0]?.each ?? null;
}

/** Whether a longer name has just one slip in it. Fields can have any name, so `player` isn't one of `layer`, and `later` isn't either. */
function isSlip(name: string, other: string): boolean {
  if (name[0] !== other[0] || name.startsWith(other) || other.startsWith(name) || distance(name, other) !== 1) return false;
  const isOneLetter = name.length === other.length && [...name].filter((letter, index) => letter !== other[index]).length === 1;
  return name.length > (isOneLetter ? 6 : 4);
}

const stemOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]*$/, '');

/** The same for files, of which only the names themselves count, not their folders and endings. */
function meantFile(path: string, files: readonly string[]): string | null {
  const near = meant(stemOf(path), files.map(stemOf));
  return near === null ? null : files.filter((each) => stemOf(each) === near).sort((a, b) => distance(path, a) - distance(path, b))[0]!;
}

const inOrder = new Intl.Collator('en', { numeric: true });
const listed = (names: readonly string[]): string => {
  const shown = names.toSorted(inOrder.compare).slice(0, 12).map((each) => `'${each}'`);
  if (names.length > shown.length) return `${shown.join(', ')} and ${names.length - shown.length} more`;
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} or ${shown.at(-1)}`;
};

/** The texts that a type allows, if it doesn't allow others. */
function namesOf(type: ts.Type): string[] {
  const all = type.isUnion() ? type.types : [type];
  return all.some(({ flags }) => flags & (TypeFlags.String | TypeFlags.Any | TypeFlags.Unknown | TypeFlags.TemplateLiteral)) ? [] : all.filter((each) => each.isStringLiteral()).map(({ value }) => value);
}

/** The files that a type suggests. It takes other texts too, since a game can put them together while it runs. */
function filesOf(type: ts.Type): string[] {
  const all = type.isUnion() ? type.types : [type];
  return all.some(({ flags }) => flags & TypeFlags.String) || !all.some((each) => each.isIntersection()) ? [] : all.filter((each) => each.isStringLiteral()).map(({ value }) => value);
}

const isPlain = (type: ts.Type): boolean => (type.isUnion() ? type.types : [type]).every(({ flags }) => flags & (TypeFlags.StringLike | TypeFlags.NumberLike | TypeFlags.BooleanLike | TypeFlags.BigIntLike));
const isIncline = (node: ts.Node | undefined): boolean => node?.getSourceFile().fileName.startsWith('/incline/') === true;
const isBrowser = (node: ts.Node | undefined): boolean => node?.getSourceFile().fileName.startsWith('/lib/lib.dom') === true;
const isOwn = (node: ts.Node | undefined): node is ts.Node => node !== undefined && !node.getSourceFile().isDeclarationFile;
const hasType = (node: ts.Node): boolean => ('type' in node && node.type !== undefined) || ts.getJSDocType(node) !== undefined;
const isCall = (node: ts.Node): node is ts.CallExpression | ts.NewExpression => ts.isCallExpression(node) || ts.isNewExpression(node);

/** What doesn't fit: a text that is no name that is wanted, or something else. */
type Misfit = { readonly names: readonly string[]; /** Null if it can be any. */ readonly text: Text | null } | { readonly names: null };
const OTHER: Misfit = { names: null };
/** A value that doesn't fit, the type that is wanted for it, and where that is said. */
interface Wanted { readonly value: ts.Expression; readonly type: ts.Type; readonly owner: ts.Node | undefined }

export class Judge {
  readonly #checker: ts.TypeChecker;
  readonly #file: ts.SourceFile;
  readonly #isTyped: boolean;
  readonly #project: Project;
  readonly #values: Values;

  constructor(program: ts.Program, file: ts.SourceFile, isTyped: boolean) {
    this.#checker = program.getTypeChecker();
    this.#file = file;
    this.#isTyped = isTyped;
    this.#project = projectOf(program);
    this.#values = new Values(this.#checker, this.#project, isTyped);
  }

  /** What to mark for a finding, which can be nothing. */
  judge(finding: Finding): readonly Mark[] {
    const { start, length, code, isGrammar } = finding;
    const node = isGrammar ? null : this.#nodeAt(start, length);
    const [, said] = /Did you mean (?:to write )?'([\w$]+)'\?$/.exec(finding.message.split('\n', 1)[0]!) ?? [];
    const near = node === null || !ts.isIdentifier(node) ? null : said ?? (finding.message.includes('Did you mean') || !(MEMBERS.has(code) || code === 2353) ? null : this.#meantMember(node));
    const message = near === null || said !== undefined ? finding.message : `${finding.message.split('\n', 1)[0]} Did you mean '${near}'?`;
    const place = { from: start, to: start + Math.max(length, 1) };
    const say = (severity: Mark['severity']): readonly Mark[] => [{ ...place, code, message, severity, ...(near !== null && { correction: { ...place, text: near } }) }];
    if (isGrammar) return say('error');
    // A type in a comment. The script runs without it.
    if (node === null) return say(this.#isTyped ? 'error' : 'warning');
    if (FITS.has(code)) {
      const found = this.#fit(node, finding);
      if (found !== null) return found;
    }
    if (COMPARISONS.has(code)) {
      const found = this.#compare(node, finding);
      if (found !== null) return found;
    }
    if (this.#isTyped) return say('error');
    if (QUIET.has(code) || ((code === 2540 || FITS.has(code)) && this.#isSetOnSomeNode(node))) return [];
    if (MEMBERS.has(code)) { const severity = this.#member(node, near !== null || code === 2551); return severity === null ? [] : say(severity); }
    if (NAMES.has(code)) return this.#isKnown(node) ? [] : say('error');
    if (SUMS.has(code)) return this.#isSum(node, code) ? [] : say('warning');
    if (USES.has(code)) return this.#isUsable(node, code) ? [] : say('error');
    // Two members of a class with the same name: the last one counts.
    if ((code === 2300 || code === 2393) && ts.isClassLike(node.parent.parent)) return say('warning');
    return say(CERTAIN.has(code) || (code < 2000 && !HARMLESS.has(code)) ? 'error' : 'warning');
  }

  /**
   * What TypeScript has nothing to say about, though the name isn't there: files and nodes in quotes, since a game
   * can also make them, and members that a script gives itself, such as `onReday() {}`.
   */
  missingNames(): readonly Mark[] {
    const found: Mark[] = [];
    const { assets } = this.#project;
    const add = (node: ts.StringLiteralLike, message: string, near: string | null, text = near): void => {
      found.push({ from: node.getStart(this.#file), to: node.end, code: 0, severity: 'warning', message: `${message}${near === null ? '' : ` Did you mean '${near}'?`}`, ...this.#correction(text, node) });
    };
    const visit = (node: ts.Node): void => {
      if (ts.isStringLiteralLike(node)) {
        const type = this.#checker.getContextualType(node);
        const files = type === undefined ? [] : filesOf(type);
        const path = node.text.replace(/^res:\/\//, '');
        // Without an ending that is known, it may be a file of the game's own.
        if (files.length > 0 && !/^[a-z]+:/i.test(path) && !files.some((each) => each === path || each.endsWith(`/${path}`))) {
          const near = meantFile(path, files);
          if (near !== null || isAsset(path)) add(node, `There is no file '${path}' in the project.`, near);
        } else if (files.length === 0 && /^[^\s:]+\/[^\s/:]+\.\w+$/.test(path) && !assets.includes(path)) {
          // A text such as `picture = 'sprites/coin.png'`, which is only used later.
          const near = meantFile(path, assets);
          if (near !== null && distance(path, near) < 4) add(node, `There is no file '${path}' in the project.`, near);
        }
        if (ts.isCallExpression(node.parent) && node.parent.arguments[0] === node && lastName(node.parent.expression) === 'find' && isIncline(this.#checker.getResolvedSignature(node.parent)?.declaration)) {
          const wrong = this.#missingNode(node.text);
          if (wrong !== null) add(node, `No scene has a node '${wrong.name}'.`, wrong.near, node.text.split('/').map((each) => (each === wrong.name ? wrong.near : each)).join('/'));
        }
      }
      if (ts.isClassLike(node)) found.push(...this.#misspelledMembers(node));
      ts.forEachChild(node, visit);
    };
    visit(this.#file);
    return found;
  }

  /** `onReday() {}` and `this.rotaton = 5`: members that a class adds to those of Incline, of which one is nearly called the same, and that nothing uses. */
  #misspelledMembers(node: ts.ClassLikeDeclaration): Mark[] {
    const base = baseOf(node);
    if (base === undefined) return [];
    const checker = this.#checker;
    const namesOfAll = (type: ts.Type): string[] => checker.getPropertiesOfType(type).filter(({ declarations }) => isIncline(declarations?.[0])).map(({ name }) => name);
    const [ofEach, ofClass] = [namesOfAll(checker.getTypeAtLocation(base)), namesOfAll(checker.getTypeAtLocation(base.expression))];
    const members = new Map<string, readonly [ts.Node, isStatic: boolean]>();
    const add = (name: ts.Node | undefined, isStatic = false): void => { if (name !== undefined && ts.isIdentifier(name) && !members.has(name.text)) members.set(name.text, [name, isStatic]); };
    for (const each of node.members) add(each.name, ts.canHaveModifiers(each) && ts.getModifiers(each)?.some(({ kind }) => kind === SyntaxKind.StaticKeyword));
    const visit = (each: ts.Node): void => {
      if (ts.isClassLike(each)) return;
      if (ts.isBinaryExpression(each) && each.operatorToken.kind === SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(each.left) && each.left.expression.kind === SyntaxKind.ThisKeyword) add(each.left.name);
      ts.forEachChild(each, visit);
    };
    node.members.forEach(visit);
    return [...members].flatMap(([name, [place, isStatic]]) => {
      const all = isStatic ? ofClass : ofEach;
      if (all.includes(name) || (['read', 'texts'] as const).some((each) => this.#project.has(each, name))) return [];
      const near = meant(name, all.filter((each) => /^on[A-Z]/.test(each) || isSlip(name, each)));
      const range = { from: place.getStart(this.#file), to: place.end };
      return near === null ? [] : [{ ...range, code: 0, severity: 'warning' as const, message: `Nothing uses '${name}'. Did you mean '${near}'?`, correction: { ...range, text: near } }];
    });
  }

  /** A name in the path of a node that is nearly that of another one. Scripts make nodes too, so there is nothing to say about others. */
  #missingNode(path: string): { readonly name: string; readonly near: string } | null {
    const { nodes } = this.#project;
    const withoutNumbers = (name: string): string => name.replaceAll(/\d+/g, '');
    for (const name of path.split('/')) {
      if (nodes.includes(name) || this.#project.has('texts', name)) continue;
      const near = meant(name, nodes);
      if (near !== null && withoutNumbers(near) !== withoutNumbers(name)) return { name, near };
    }
    return null;
  }

  /** The smallest piece of code at a place. Null if there is a comment. */
  #nodeAt(start: number, length: number): ts.Node | null {
    let node: ts.Node = this.#file;
    for (let next: ts.Node | undefined = node; next !== undefined;) {
      node = next;
      next = ts.forEachChild(node, (child) => (child.getStart(this.#file) <= start && start + length <= child.end && child.end > start ? child : undefined));
    }
    const inside = ts.forEachChild(node, (child) => (child.pos <= start && start < child.end && child.getStart(this.#file) > start ? child : undefined));
    return inside !== undefined || start < node.getStart(this.#file) || (node === this.#file && length > 0 && start < this.#file.end && this.#isComment(start)) ? null : node;
  }

  #isComment(start: number): boolean {
    const before = this.#file.text.lastIndexOf('/*', start);
    return before >= 0 && this.#file.text.indexOf('*/', before) >= start;
  }

  #correction(text: string | null, node: ts.Node | null | undefined): Pick<Mark, 'correction'> {
    return text === null || !node || node.getSourceFile() !== this.#file ? {} : { correction: { from: node.getStart(this.#file) + 1, to: node.end - 1, text } };
  }

  /** Null if there is nothing better to say than TypeScript does. */
  #aboutText({ names, text }: Misfit & { readonly names: readonly string[] }, { from, to }: Range, code: number): Mark | null {
    const severity = this.#isTyped ? 'error' : 'warning';
    if (text === null) return this.#isTyped ? null : { from, to, code, severity, message: `This can be any text, but only ${listed(names).replace(/ or (?='[^']*'$)/, ' and ')} work here.` };
    const near = text.isWhole ? meant(String(text), names) : null;
    const isMeant = near === null ? `It can be ${listed(names)}.` : `Did you mean '${near}'?`;
    return { from, to, code, severity, message: `${text.isWhole ? `There is no '${text}' here.` : `Nothing here is called '${text}'.`} ${isMeant}`, ...this.#correction(near, text.node) };
  }

  // Types that don't fit

  #fit(node: ts.Node, { start, length, code }: Finding): readonly Mark[] | null {
    const place = { from: start, to: start + length };
    const call = callOf(node);
    if (call !== null && (code === 2345 || code === 2769)) return this.#call(call, node, place, code);
    if (!this.#isTyped && call !== null && code !== 2561 && this.#isOpenParameter(call, node)) return [];
    if (!this.#isTyped && ts.isElementAccessExpression(node) && this.#isOwnList(node.expression)) return [];
    const wanted = this.#wanted(node);
    if (wanted === null) return null;
    const { value, type, owner } = wanted;
    if (this.#isTyped ? !isIncline(owner) : isOwn(owner) && !hasType(owner)) return this.#isTyped ? null : this.#canBecome(value, type, owner!) ? [] : null;
    const misfit = this.#misfit(value, type, owner);
    if (misfit === null) return code === 2353 || code === 2561 ? null : call === null ? [] : (this.#call(call, node, place, code) ?? []);
    if (misfit.names === null) return null;
    const mark = this.#aboutText(misfit, place, code);
    return mark && [mark];
  }

  #wanted(node: ts.Node): Wanted | null {
    const { parent } = node;
    const checker = this.#checker;
    if (ts.isBinaryExpression(parent) && parent.left === node && parent.operatorToken.kind === SyntaxKind.EqualsToken) return this.#wantedBy(node as ts.Expression, parent.right);
    if (ts.isVariableDeclaration(parent) && parent.initializer !== undefined && parent.name === node) return { value: parent.initializer, type: checker.getTypeAtLocation(node), owner: parent };
    if (ts.isPropertyDeclaration(parent) && parent.initializer !== undefined && parent.name === node && ts.isIdentifier(node)) {
      const base = ts.isClassLike(parent.parent) ? baseOf(parent.parent) : undefined;
      const symbol = base && checker.getPropertyOfType(checker.getTypeAtLocation(base), node.text);
      return symbol === undefined || hasType(parent) ? null : { value: parent.initializer, type: checker.getTypeOfSymbol(symbol), owner: symbol.declarations?.[0] };
    }
    const value = ts.isPropertyAssignment(parent) && parent.name === node ? parent.initializer : ts.isShorthandPropertyAssignment(parent) ? parent.name : ts.isExpression(node) && ts.isArrayLiteralExpression(parent) ? node : null;
    if (value === null) return null;
    const type = checker.getContextualType(value);
    const object = ts.isObjectLiteralExpression(parent.parent) ? checker.getContextualType(parent.parent) : undefined;
    const property = object && nameOf(parent) !== null ? checker.getPropertyOfType(checker.getNonNullableType(object), nameOf(parent)!) : undefined;
    return type === undefined ? null : { value, type, owner: property?.declarations?.[0] ?? this.#signatureOf(parent)?.declaration };
  }

  #wantedBy(place: ts.Expression, value: ts.Expression): Wanted {
    const checker = this.#checker;
    const symbol = this.#values.symbolOf(place);
    // In JavaScript, `this.layer = …` counts as a property of the script's own class, though it is that of Incline's.
    const around = ts.isPropertyAccessExpression(place) && place.expression.kind === SyntaxKind.ThisKeyword ? ts.findAncestor(place, ts.isClassLike) : undefined;
    const base = around && baseOf(around);
    const inherited = base && symbol && checker.getPropertyOfType(checker.getTypeAtLocation(base), symbol.name);
    return { value, type: checker.getTypeAtLocation(place), owner: (inherited ?? symbol)?.declarations?.[0] };
  }

  #signatureOf(node: ts.Node): ts.Signature | undefined {
    const call = callOf(node);
    return call === null ? undefined : this.#checker.getResolvedSignature(call);
  }

  /** Null if it fits after all, once it is known where its texts, lists and objects come from. */
  #misfit(value: ts.Expression, type: ts.Type, owner: ts.Node | undefined, depth = 0): Misfit | null {
    const checker = this.#checker;
    const own = checker.getTypeAtLocation(value);
    if (checker.isTypeAssignableTo(own, type) || (!this.#isTyped && owner !== undefined && this.#isTurned(value, own, owner))) return null;
    if (depth > 6) return OTHER;
    const names = namesOf(type);
    if (names.length > 0 && (own.isUnion() ? own.types : [own]).some(({ flags }) => flags & TypeFlags.StringLike)) {
      return this.#aboutNames(names, this.#values.texts(value));
    }
    const values = this.#values.of(value);
    if (values === null || values.length === 0) return !this.#isTyped && own.isUnion() && own.types.some((each) => checker.isTypeAssignableTo(each, type)) ? null : OTHER;
    for (const each of values) {
      const misfit = !('kind' in each) ? OTHER : each === value ? this.#inside(each, type, depth) : this.#misfit(each, type, owner, depth + 1);
      if (misfit !== null) return misfit;
    }
    return null;
  }

  #aboutNames(names: readonly string[], texts: readonly Text[] | null): Misfit | null {
    if (texts === null) return { names, text: null };
    const wrong = texts.find((text) => !names.some((name) => text.fits(name)));
    return wrong === undefined ? null : { names, text: wrong };
  }

  /** The same for what is written in a list or an object. */
  #inside(value: ts.Expression, type: ts.Type, depth: number): Misfit | null {
    const checker = this.#checker;
    const all = type.isUnion() ? type.types : [type];
    const found = all.map((each): Misfit | null => {
      if (ts.isArrayLiteralExpression(value)) {
        const isTuple = checker.isTupleType(each);
        if ((!checker.isArrayType(each) && !isTuple) || (isTuple && this.#isTyped) || value.elements.some(ts.isSpreadElement)) return OTHER;
        const wanted = checker.getTypeArguments(each as ts.TypeReference);
        if (isTuple && value.elements.length !== wanted.length) return OTHER;
        return first(value.elements.map((element, index) => (wanted[isTuple ? index : 0] === undefined ? OTHER : this.#misfit(element, wanted[isTuple ? index : 0]!, undefined, depth + 1))));
      }
      if (!ts.isObjectLiteralExpression(value) || !(each.flags & TypeFlags.Object) || checker.isArrayLikeType(each)) return OTHER;
      const has = new Set(value.properties.map(nameOf));
      if (has.has(null) || checker.getPropertiesOfType(each).some(({ name, flags }) => !(flags & ts.SymbolFlags.Optional) && !has.has(name))) return OTHER;
      return first(value.properties.map((property) => {
        const wanted = checker.getPropertyOfType(each, nameOf(property)!);
        if (wanted === undefined) return null;
        const inner = ts.isPropertyAssignment(property) ? property.initializer : ts.isShorthandPropertyAssignment(property) ? property.name : null;
        return inner === null ? OTHER : this.#misfit(inner, checker.getTypeOfSymbol(wanted), wanted.declarations?.[0], depth + 1);
      }));
    });
    return found.includes(null) ? null : (found.find((each) => each !== null && each.names !== null) ?? OTHER);
  }

  /** Whether the browser or Triangle make what they need of this: a text of a number, or a number of `'5'`. */
  #isTurned(value: ts.Expression, own: ts.Type, owner: ts.Node): boolean {
    const { type, name, parent } = owner as { readonly type?: ts.TypeNode; readonly name?: ts.Node; readonly parent: { readonly name?: ts.Node } };
    const [wanted, member, around] = [type, name, parent.name].map((each) => each?.getText() ?? '') as [string, string, string];
    const isLib = owner.getSourceFile().fileName.startsWith('/lib/');
    if (/\bstring\b/.test(wanted) && (own.isUnion() ? own.types : [own]).every(({ flags }) => flags & (TypeFlags.NumberLike | TypeFlags.BooleanLike))) {
      // `style.width = 5` has no unit, so it does nothing.
      return isLib ? !(around.startsWith('CSSStyle') && /bottom|gap|(?<!line)height|left|margin|padding|radius|right|size|top|width/i.test(member)) : isIncline(owner) && member === 'text';
    }
    return isLib && /\bnumber\b/.test(wanted) && (/^is(?:Finite|NaN)$/.test(around) || this.#isNumeric(value));
  }

  /** Whether this is a text that is a number, such as `'5'`. */
  #isNumeric(value: ts.Expression): boolean {
    return this.#values.texts(value)?.every((text) => text.isWhole && String(text).trim() !== '' && !Number.isNaN(Number(text))) === true;
  }

  /** TypeScript only says what is wrong with the first value that a function is given. If that is fine, the others are looked at. */
  #call(call: ts.CallExpression | ts.NewExpression, node: ts.Node, place: Range, code: number): readonly Mark[] | null {
    const checker = this.#checker;
    const candidates: ts.Signature[] = [];
    const resolved = checker.getResolvedSignature(call, candidates);
    if (resolved === undefined) return null;
    if (!this.#isTyped && ts.isPropertyAccessExpression(call.expression) && isAdding(call.expression.name.text) && this.#isOwnList(call.expression.expression)) return [];
    const values = call.arguments ?? [];
    const signatures = code !== 2769 ? [resolved] : candidates.flatMap((each) => (each.declaration === resolved.declaration ? [resolved] : each.typeParameters === undefined ? [each] : []));
    if (this.#isTyped && !signatures.every(({ declaration }) => isIncline(declaration))) return null;
    const isOpen = values.map((value) => !this.#isTyped && this.#isOpenParameter(call, value));
    const types = signatures.map((signature) => values.map((_value, index) => (isOpen[index] ? undefined : this.#typeOfParameter(signature, index, call))));
    const about = signatures.map(({ parameters }, one) => values.map((value, index) => {
      const type = types[one]![index];
      if (type === undefined) return null;
      if (!ts.isSpreadElement(value)) return this.#misfit(value, type, (parameters[index] ?? parameters.at(-1))?.valueDeclaration);
      const names = namesOf(type);
      return names.length === 0 ? (this.#isTyped ? OTHER : null) : this.#aboutNames(names, this.#values.textsIn(value.expression));
    }));
    const fitting = types.filter((_types, one) => about[one]!.every((each) => each === null));
    if (fitting.length > 0) {
      const unknown = values.flatMap((value, index) => (ts.isObjectLiteralExpression(value) ? this.#unknownNames(value, fitting.map((each) => each[index]), code) : []));
      if (unknown.length > 0) return unknown;
      // If TypeScript would take all of it, this doesn't say why something is wrong.
      return fitting.every((each) => each.every((type, index) => !isOpen[index] && !ts.isSpreadElement(values[index]!) && (type === undefined || checker.isTypeAssignableTo(checker.getTypeAtLocation(values[index]!), type)))) ? null : [];
    }
    // What is said about a text is better than what is said about a type.
    const [misfits] = about.toSorted((a, b) => Number(b.some((each) => each?.names)) - Number(a.some((each) => each?.names)));
    const index = misfits!.findIndex((each) => each !== null);
    const misfit = misfits![index]!;
    const value = values[index]!;
    const isSame = value === node || code === 2769;
    const range = isSame ? place : { from: value.getStart(this.#file), to: value.end };
    if (misfit.names !== null) {
      const mark = this.#aboutText(misfit, code === 2769 ? { from: value.getStart(this.#file), to: value.end } : range, code);
      return mark && [mark];
    }
    if (isSame) return null;
    const type = types[about.indexOf(misfits!)]![index]!;
    return [{ ...range, code, severity: this.#isTyped ? 'error' : 'warning', message: `Argument of type '${checker.typeToString(checker.getTypeAtLocation(value))}' is not assignable to parameter of type '${checker.typeToString(type)}'.` }];
  }

  /** Options that a function doesn't have. */
  #unknownNames(object: ts.ObjectLiteralExpression, types: readonly (ts.Type | undefined)[], code: number): Mark[] {
    const checker = this.#checker;
    const wanted = types.map((type) => type && checker.getApparentType(checker.getNonNullableType(type)));
    const names = wanted.flatMap((type) => (type === undefined ? [] : type.isUnion() ? type.types.flatMap((each) => checker.getPropertiesOfType(each)) : checker.getPropertiesOfType(type))).map(({ name }) => name);
    if (names.length === 0 || wanted.some((type) => type === undefined || type.flags & TypeFlags.Any || checker.getIndexTypeOfType(type, ts.IndexKind.String) !== undefined)) return [];
    return object.properties.filter((each) => nameOf(each) !== null && !names.includes(nameOf(each)!)).map((each) => {
      const [name, place] = [nameOf(each)!, { from: each.name!.getStart(this.#file), to: each.name!.end }];
      const near = meant(name, names);
      return { ...place, code, severity: this.#isTyped ? 'error' : 'warning', message: `Nothing here is called '${name}'.${near === null ? '' : ` Did you mean '${near}'?`}`, ...(near !== null && { correction: { ...place, text: near } }) };
    });
  }

  #typeOfParameter({ parameters }: ts.Signature, index: number, call: ts.Node): ts.Type | undefined {
    const parameter = parameters[index] ?? parameters.at(-1);
    if (parameter === undefined) return undefined;
    const type = this.#checker.getTypeOfSymbolAtLocation(parameter, call);
    const { valueDeclaration: node } = parameter;
    if (node !== undefined && ts.isParameter(node) && node.dotDotDotToken !== undefined) return this.#checker.getIndexTypeOfType(type, ts.IndexKind.Number);
    return parameters[index] === undefined ? undefined : type;
  }

  /** The list in `list.push('a')` and `list[0] = 'a'`, if only its first items say what is in it. A list can hold different things. */
  #isOwnList(list: ts.Expression): boolean {
    const [owner] = this.#values.symbolOf(list)?.declarations ?? [];
    return ts.isArrayLiteralExpression(list) || (isOwn(owner) && !hasType(owner));
  }

  /** Whether a function of the script itself takes an object here, of which only the script's own code says what is in it. */
  #isOpenParameter(call: ts.CallExpression | ts.NewExpression, node: ts.Node): boolean {
    const index = (call.arguments ?? []).findIndex((each) => ts.findAncestor(node, (parent) => parent === each) !== undefined);
    const declaration = this.#checker.getResolvedSignature(call)?.declaration;
    const parameter = isOwn(declaration) ? (declaration as ts.SignatureDeclaration).parameters[index] : undefined;
    return parameter !== undefined && !hasType(parameter) && !isPlain(this.#checker.getTypeAtLocation(parameter));
  }

  /** Whether a variable without a type can become this without looking wrong: an object with other properties, or something in place of `false`. */
  #canBecome(value: ts.Expression, type: ts.Type, owner: ts.Node): boolean {
    if ('initializer' in owner && (owner.initializer as ts.Node | undefined)?.kind === SyntaxKind.FalseKeyword) return true;
    if (ts.isBinaryExpression(owner.parent) && owner.parent.right.kind === SyntaxKind.FalseKeyword) return true;
    return !isPlain(type) && !isPlain(this.#checker.getTypeAtLocation(value));
  }

  /** `node.text = 'x'`, which is right for a label, though other nodes have something else as their `text`. */
  #isSetOnSomeNode(node: ts.Node): boolean {
    const target = ts.isIdentifier(node) && ts.isPropertyAccessExpression(node.parent) && node.parent.name === node ? node.parent : node;
    if (!ts.isPropertyAccessExpression(target) || !ts.isBinaryExpression(target.parent) || target.parent.left !== target) return false;
    return this.#isSomeNode(target.expression, this.#checker.getNonNullableType(this.#checker.getTypeAtLocation(target.expression))) && this.#project.canNodeSet(target.name.text);
  }

  // Members and names

  /** How bad it is that something doesn't have a member, as far as is known. */
  #member(node: ts.Node, isAlike: boolean): Mark['severity'] | null {
    const { parent } = node;
    const project = this.#project;
    const name = ts.isIdentifier(node) || ts.isStringLiteralLike(node) || ts.isPrivateIdentifier(node) ? node.text : null;
    if (name === null) return 'warning';
    if (ts.isBindingElement(parent)) {
      const owner = ts.findAncestor(parent, (each) => ts.isParameter(each) || ts.isVariableDeclaration(each));
      return owner !== undefined && ts.isParameter(owner) && !hasType(owner) ? null : project.has('written', name) ? null : 'warning';
    }
    if (!ts.isPropertyAccessExpression(parent) && !ts.isElementAccessExpression(parent)) return 'warning';
    const object = parent.expression;
    const type = this.#checker.getTypeAtLocation(object);
    // This is something that TypeScript has ruled out, but it doesn't see what happens in between.
    if (type.flags & TypeFlags.Never) return null;
    if (this.#couldHave(object, type, name) || /^(?:moz|ms|webkit)[A-Z]/.test(name)) return null;
    // One script sets it, and one reads it.
    const isSet = project.has('written', name) || project.has('globals', name);
    if (isSet && project.has('read', name)) return null;
    // `Did you mean 'worth'?` is worth saying, even if the script is careful.
    if (project.has('asked', name)) return isAlike ? 'warning' : null;
    // A page can have more than what TypeScript knows.
    if (isSet || !fails(parent) || (type.symbol?.declarations ?? []).some(isBrowser)) return 'warning';
    return 'error';
  }

  /** The member with nearly the same name. */
  #meantMember(node: ts.Node): string | null {
    const { parent } = node;
    const checker = this.#checker;
    const type = !ts.isIdentifier(node) ? undefined : ts.isPropertyAccessExpression(parent) ? checker.getTypeAtLocation(parent.expression) : ts.isBindingElement(parent) ? checker.getTypeAtLocation(parent.parent) : ts.isObjectLiteralExpression(parent.parent) ? checker.getContextualType(parent.parent) : undefined;
    return type === undefined ? null : meant((node as ts.Identifier).text, checker.getPropertiesOfType(checker.getApparentType(checker.getNonNullableType(type))).map(({ name }) => name));
  }

  /** Whether what is there can have this member: one of the things that it can be has it, or a class below its own. */
  #couldHave(object: ts.Expression, type: ts.Type, name: string): boolean {
    const checker = this.#checker;
    const has = (each: ts.Type): boolean => {
      if (each.isUnion()) return each.types.some(has);
      const general = checker.getApparentType(each);
      const { symbol } = general as { readonly symbol?: ts.Symbol };
      return (each.flags & TypeFlags.Any) !== 0 || checker.getPropertyOfType(general, name) !== undefined || (symbol !== undefined && (this.#project.canHave(symbol, name) || (this.#isSomeNode(object, each) && this.#project.canNodeHave(name))));
    };
    // `this.constructor.count` is a static one.
    if (ts.isPropertyAccessExpression(object) && object.name.text === 'constructor') return this.#couldHave(object.expression, checker.getTypeAtLocation(object.expression), name);
    return has(type) || this.#given(object).some(has);
  }

  /** Whether this can be any node, since all that is known is where it is in the scene. Then it can also be a label or a button. */
  #isSomeNode(object: ts.Expression, type: ts.Type): boolean {
    if (type.symbol?.name !== 'Node2D' || !isIncline(type.symbol.declarations?.[0])) return false;
    const source = this.#source(object);
    if (source.kind === SyntaxKind.ThisKeyword || ts.isNewExpression(source)) return false;
    // The editor knows the nodes of scenes by their names.
    const declaration = ts.isCallExpression(source) ? this.#checker.getResolvedSignature(source)?.declaration : undefined;
    return !(declaration?.typeParameters ?? []).some(({ constraint }) => constraint?.getText().includes('ProjectNodes'));
  }

  /** The code that a variable or field gets its value from, if that is one place. */
  #source(node: ts.Expression, depth = 0): ts.Expression {
    if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isAsExpression(node)) return this.#source(node.expression, depth);
    const symbol = ts.isIdentifier(node) || ts.isPropertyAccessExpression(node) ? this.#values.symbolOf(node) : undefined;
    const [owner] = symbol?.declarations ?? [];
    if (symbol === undefined || !isOwn(owner) || depth > 6) return node;
    const written = this.#project.writes(symbol.name).filter(({ target }) => this.#values.symbolOf(target) === symbol);
    const initial = ts.isVariableDeclaration(owner) || ts.isPropertyDeclaration(owner) ? owner.initializer : undefined;
    const sources = [...(initial === undefined || initial.kind === SyntaxKind.NullKeyword ? [] : [initial]), ...written.map(({ value }) => value)];
    return sources.length === 1 && written.every(({ how }) => how === 'value') ? this.#source(sources[0]!, depth + 1) : node;
  }

  /** The types of all that a variable or field without a type is set to. */
  #given(node: ts.Expression): ts.Type[] {
    const symbol = ts.isIdentifier(node) || ts.isPropertyAccessExpression(node) ? this.#values.symbolOf(node) : undefined;
    const [owner] = symbol?.declarations ?? [];
    if (symbol === undefined || !isOwn(owner) || hasType(owner)) return [];
    return this.#project.writes(symbol.name).filter(({ how, target, value }) => how === 'value' && this.#values.symbolOf(target) === symbol && ts.findAncestor(node, (each) => each === value) === undefined).map(({ value }) => this.#checker.getTypeAtLocation(value));
  }

  /** Whether a name exists while the game runs, though nothing in the script makes it. */
  #isKnown(node: ts.Node): boolean {
    const { parent } = node;
    if (ts.isTypeOfExpression(parent) || !ts.isIdentifier(node)) return ts.isTypeOfExpression(parent);
    return this.#project.has('globals', node.text) || this.#project.has('askedNames', node.text);
  }

  // Values

  /** Whether this still gives a number: true counts as 1, and a date as its time. */
  #isSum(node: ts.Node, code: number): boolean {
    const isCounted = (each: ts.Node): boolean => {
      if (!ts.isExpression(each)) return false;
      const type = this.#checker.getTypeAtLocation(each);
      const all = type.isUnion() ? type.types : [type];
      // The items of `[0.05, 'Perfect', 100]` are said to be numbers or texts, though the code knows which is which.
      if (all.some((one) => one.flags & (TypeFlags.NumberLike | TypeFlags.BooleanLike | TypeFlags.Any) || one.symbol?.name === 'Date')) return true;
      return all.every((one) => one.flags & TypeFlags.StringLike) && this.#isNumeric(each);
    };
    if (code !== 2365) return isCounted(node);
    const sum = ts.isBinaryExpression(node) ? node : ts.isBinaryExpression(node.parent) ? node.parent : null;
    return sum !== null && isCounted(sum.left) && isCounted(sum.right);
  }

  #compare(node: ts.Node, { start, length, code }: Finding): readonly Mark[] | null {
    const checker = this.#checker;
    const sides = ts.isBinaryExpression(node) ? ([node.left, node.right] as const) : ts.isExpression(node) && ts.isCaseClause(node.parent) ? ([node.parent.parent.parent.expression, node] as const) : null;
    if (sides === null) return null;
    // What a name stands for in general. TypeScript goes by what it was set to last, and doesn't see what functions do in between.
    const general = (each: ts.Expression): ts.Type => {
      const symbol = ts.isIdentifier(each) || ts.isPropertyAccessExpression(each) ? this.#values.symbolOf(each) : undefined;
      return symbol === undefined ? checker.getTypeAtLocation(each) : checker.getTypeOfSymbol(symbol);
    };
    const [left, right] = sides.map(general) as [ts.Type, ts.Type];
    for (const [names, text] of [[namesOf(left), right], [namesOf(right), left]] as const) {
      if (names.length > 1 && text.isStringLiteral() && !names.includes(text.value) && (!this.#isTyped || sides.some((each) => isIncline(this.#values.symbolOf(each)?.declarations?.[0])))) {
        const side = sides.find((each) => ts.isStringLiteralLike(each) && each.text === text.value);
        const near = meant(text.value, names);
        return [{ from: start, to: start + length, code, severity: this.#isTyped ? 'error' : 'warning', message: `This is never '${text.value}'. ${near === null ? `It can be ${listed(names)}.` : `Did you mean '${near}'?`}`, ...this.#correction(near, side) }];
      }
    }
    if (this.#isTyped) return null;
    const parts = (type: ts.Type): readonly ts.Type[] => (type.isUnion() ? type.types : [type]);
    const isPossible = parts(left).some((a) => parts(right).some((b) => checker.isTypeAssignableTo(a, b) || checker.isTypeAssignableTo(b, a)));
    // `const LEVEL = 'easy'` at the top of a script is a setting, which the code asks for.
    const isSetting = sides.some((each) => {
      const owner = ts.isIdentifier(each) ? this.#values.symbolOf(each)?.valueDeclaration : undefined;
      return owner !== undefined && ts.isVariableDeclaration(owner) && ts.isVariableStatement(owner.parent.parent) && ts.isSourceFile(owner.parent.parent.parent);
    });
    const isSameKind = checker.isTypeAssignableTo(checker.getBaseTypeOfLiteralType(left), checker.getBaseTypeOfLiteralType(right));
    return isPossible || (isSetting && isSameKind) ? [] : null;
  }

  /** Whether something can be called, made with `new` or gone through after all, since the script also sets it to something else. */
  #isUsable(node: ts.Node, code: number): boolean {
    const each = ts.isIdentifier(node) && ts.isPropertyAccessExpression(node.parent) && node.parent.name === node ? node.parent : ts.isExpression(node) ? node : null;
    if (each === null) return false;
    const type = this.#checker.getTypeAtLocation(each);
    if (type.flags & TypeFlags.Never) return true;
    // `if ('melt' in rock)` makes it something of which nothing is known, which has no symbol.
    const isCallable = (one: ts.Type): boolean => (one.flags & (TypeFlags.Any | TypeFlags.Unknown)) !== 0 || ((one.flags & TypeFlags.Object) !== 0 && (one.symbol as ts.Symbol | undefined) === undefined) || one.getCallSignatures().length > 0 || one.getConstructSignatures().length > 0;
    const isList = (one: ts.Type): boolean => (one.flags & (TypeFlags.Any | TypeFlags.StringLike)) !== 0 || this.#checker.isArrayLikeType(one) || this.#checker.getPropertiesOfType(one).some(({ name }) => name.startsWith('__@iterator'));
    const isFit = code === 2349 || code === 2351 || code === 6234 ? isCallable : [2461, 2488, 2495, 2548, 2549, 2763, 2764, 2765, 2766].includes(code) ? isList : () => false;
    const canBe = (one: ts.Type): boolean => (one.isUnion() ? one.types.some(canBe) : isFit(one));
    return canBe(type) || this.#given(each).some(canBe);
  }
}

const first = (misfits: readonly (Misfit | null)[]): Misfit | null => misfits.find((each) => each !== null) ?? null;
const nameOf = (node: ts.Node): string | null => { const { name } = node as { readonly name?: ts.Node }; return name !== undefined && (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) ? name.text : null; };

const baseOf = (node: ts.ClassLikeDeclaration): ts.ExpressionWithTypeArguments | undefined => node.heritageClauses?.find(({ token }) => token === SyntaxKind.ExtendsKeyword)?.types[0];

/** The call that something is said about: of one of its values, of something in them, or of its name. */
function callOf(node: ts.Node): ts.CallExpression | ts.NewExpression | null {
  for (let each = node; each.parent !== undefined; each = each.parent) {
    const { parent } = each;
    if (isCall(parent)) return parent;
    if (!ts.isPropertyAccessExpression(parent) && !ts.isObjectLiteralExpression(parent) && !ts.isObjectLiteralElementLike(parent) && !ts.isArrayLiteralExpression(parent) && !ts.isParenthesizedExpression(parent)) return null;
  }
  return null;
}

/** Whether code stops if this is undefined: it is called, or something is read from it. */
function fails(node: ts.Expression): boolean {
  const { parent } = node;
  if (ts.isParenthesizedExpression(parent) || ts.isNonNullExpression(parent)) return fails(parent);
  if (isCall(parent)) return parent.expression === node && !(ts.isCallExpression(parent) && parent.questionDotToken !== undefined);
  if (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) return parent.expression === node && parent.questionDotToken === undefined;
  return ts.isTaggedTemplateExpression(parent) || (ts.isForOfStatement(parent) && parent.expression === node) || (ts.isSpreadElement(parent) && !ts.isObjectLiteralExpression(parent.parent));
}

const projects = new WeakMap<ts.Program, Project>();
function projectOf(program: ts.Program): Project {
  const known = projects.get(program);
  if (known !== undefined) return known;
  const project = new Project(program.getSourceFiles().filter(({ fileName }) => !fileName.startsWith('/lib/') || fileName.startsWith('/lib/lib.dom')));
  projects.set(program, project);
  return project;
}
