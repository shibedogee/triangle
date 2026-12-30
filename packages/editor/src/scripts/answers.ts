/**
 * Knows what scripts mean: TypeScript's language service for JavaScript, TypeScript and CoffeeScript. Of a script in Dart
 * it only knows what the others can use of it. It runs in the worker, and in tests.
 */
import { isScript, NO_TAGS } from '@triangle/scripts';
import { dartLibrary, type DartLibrary, DartScripts, type Declared, declarationsOf, type ForeignScript } from '@triangle/scripts/dart';
import CoffeeScript from 'coffeescript';
import ts from 'typescript-js';
import { type Cursor, cursorsAt, read, type Reading, rangeInJs, toCoffee, toJs } from './coffee.ts';
import { formatCoffee } from './coffee-format.ts';
import { HELPERS } from './coffee-shadow.ts';
import { dartView } from './dart-view.ts';
import { headFor, type InclineName, namesIn } from './head.ts';
import { type Finding, Judge, type Mark } from './marks.ts';
import type { ApiName, Asked, Completion, Definition, Fix, Found, Hover, OutlineEntry, Part, Problem, Range, Signature, TextEdit } from './protocol.ts';

const ROOT = '/project/';
const COFFEE = '.coffee';
/** What the JavaScript that stands for CoffeeScript uses. */
const HELPERS_FILE = '/triangle-coffee.d.ts';

interface File { text: string; version: number }
const files = new Map<string, File>();
const coffees = new Map<string, Reading>();
/** The names of Incline, which are there without an import. */
const incline = new Map<string, InclineName>();
/** How long the line is that each script has before it in the service. See head.ts */
const heads = new Map<string, number>();
let version = 0;

/** Scripts in Dart, and how each looks in the service. */
const darts = new Map<string, { readonly source: string; readonly places: Declared['places'] }>();
let library: DartLibrary | null = null;
let isDartNew = false;

const isCoffee = (path: string): boolean => path.endsWith(COFFEE);
const isDart = (path: string): boolean => path.endsWith('.dart');
/** What the service calls a script. CoffeeScript is asked about as the JavaScript that it becomes. */
const nameOf = (path: string): string => ROOT + path + (isCoffee(path) ? '.js' : isDart(path) ? '.d.ts' : '');
const pathOf = (name: string): string => name.slice(ROOT.length).replace(/(?<=\.coffee)\.js$|(?<=\.dart)\.d\.ts$/, '');

function put(name: string, text: string): void {
  if (files.get(name)?.text !== text) files.set(name, { text, version: (version += 1) });
}

/** A script, with the names of Incline. From here on, places are of the script alone, except in what the service gets and says. */
function putScript(name: string, js: string): void {
  const head = headFor(js, name.endsWith('.ts'), incline);
  heads.set(name, head.length);
  put(name, head + js);
}
const headOf = (name: string): number => heads.get(name) ?? 0;

// CoffeeScript is asked about as JavaScript that is written for that. See coffee-shadow.ts

function isJavaScript(js: string): boolean {
  const file = ts.createSourceFile('a.js', js, ts.ScriptTarget.ES2022, false, ts.ScriptKind.JS);
  const hasTags = (node: ts.Node): boolean => ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node) || ts.forEachChild(node, hasTags) === true;
  return (file as unknown as { readonly parseDiagnostics: readonly unknown[] }).parseDiagnostics.length === 0 && !(js.includes('<') && hasTags(file));
}

function setCoffee(path: string, source: string): void {
  if (coffees.get(path)?.source === source) return;
  const reading = read(source, isJavaScript)!;
  coffees.set(path, reading);
  // If nothing can be understood, others go on with what was there before.
  if (reading.shadow.js !== '' || !files.has(nameOf(path))) putScript(nameOf(path), reading.shadow.js);
}

/** Puts the code of a cursor in the place of a script, until something else is asked about it. */
function showCursor(path: string, { js }: Cursor): void { putScript(nameOf(path), js); }
function showScripts(): void {
  for (const [path, { shadow }] of coffees) if (shadow.js !== '') putScript(nameOf(path), shadow.js);
  if (isDartNew) showDart();
}

/** Writes down again what the other languages can use of the scripts in Dart. */
function showDart(): void {
  isDartNew = false;
  if (darts.size === 0 || library === null) return;
  const others = [...files.keys()].filter((name) => name.startsWith(ROOT) && !isDart(pathOf(name)) && isScript(pathOf(name)));
  const scripts = new DartScripts(new Map([...darts].map(([path, { source }]) => [path, source])), new Map(others.map((name) => [pathOf(name), { code: '', classes: classesIn(files.get(name)!.text) }])), library);
  for (const [path, { source }] of darts) {
    const { code, places } = declarationsOf(scripts, path);
    darts.set(path, { source, places });
    putScript(nameOf(path), code);
  }
}

/** The classes that a script exports, by their names alone. */
function classesIn(js: string): ForeignScript['classes'] {
  const found: { name: string; exported: string; engine: string; isFromDart: boolean }[] = [];
  const own = new Set<string>();
  const add = (name: string, exported: string): void => void found.push({ name, exported, engine: 'Node2D', isFromDart: false });
  for (const node of ts.createSourceFile('a.ts', js, ts.ScriptTarget.ES2022).statements) {
    if (ts.isClassDeclaration(node)) {
      const flags = ts.getCombinedModifierFlags(node);
      const name = node.name?.text ?? 'default';
      own.add(name);
      if (flags & ts.ModifierFlags.Export) add(name, flags & ts.ModifierFlags.Default ? 'default' : name);
    } else if (ts.isExportDeclaration(node) && node.exportClause !== undefined && ts.isNamedExports(node.exportClause)) {
      for (const { name, propertyName } of node.exportClause.elements) if (own.has((propertyName ?? name).text)) add((propertyName ?? name).text, name.text);
    } else if (ts.isExportAssignment(node) && ts.isIdentifier(node.expression)) add(node.expression.text, 'default');
  }
  return found;
}

/** What scripts in Dart can use of these scripts, and of those that these need. */
function describeForDart(paths: readonly string[]): Readonly<Record<string, ForeignScript>> {
  showScripts();
  const found: Record<string, ForeignScript> = {};
  const queue = [...paths];
  for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
    if (found[path] !== undefined || !files.has(nameOf(path)) || library === null) continue;
    const program = serviceFor(path).getProgram()!;
    const needs = new Set<string>();
    found[path] = dartView({ program, file: program.getSourceFile(nameOf(path))!, pathOf: ({ fileName }) => (fileName.startsWith(ROOT) ? pathOf(fileName) : null), needs }, library);
    queue.push(...needs);
  }
  return found;
}

const placeAt = (text: string, at: number): { line: number; column: number } => {
  const before = text.slice(0, at);
  return { line: before.split('\n').length - 1, column: at - before.lastIndexOf('\n') - 1 };
};

// TypeScript

const shared: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, moduleDetection: ts.ModuleDetectionKind.Force,
  lib: ['lib.es2024.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts', 'lib.esnext.decorators.d.ts'], types: [], paths: { incline: ['/incline/index.d.ts'] }, allowJs: true, checkJs: true, allowImportingTsExtensions: true, noEmit: true, resolveJsonModule: true, skipLibCheck: true, useDefineForClassFields: true,
};
const registry = ts.createDocumentRegistry();

function createService(options: ts.CompilerOptions): ts.LanguageService {
  const host: ts.LanguageServiceHost = {
    getCompilationSettings: () => options,
    getScriptFileNames: () => [...[...files.keys()].filter((name) => name.startsWith(ROOT)), HELPERS_FILE],
    getProjectVersion: () => String(version),
    getScriptVersion: (name) => String(files.get(name)?.version ?? 0),
    getScriptSnapshot: (name) => { const text = files.get(name)?.text; return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text); },
    getCurrentDirectory: () => '/',
    getDefaultLibFileName: () => '/lib/lib.es2024.d.ts',
    fileExists: (name) => files.has(name),
    readFile: (name) => files.get(name)?.text,
    directoryExists: () => true,
    getDirectories: () => [],
    resolveModuleNameLiterals: (literals, from) => literals.map(({ text }) => ({ resolvedModule: resolve(text, from) })),
  };
  return ts.createLanguageService(host, registry);
}

function resolve(text: string, from: string): ts.ResolvedModuleFull | undefined {
  if (text === 'incline') return { resolvedFileName: '/incline/index.d.ts', extension: ts.Extension.Dts };
  if (!text.startsWith('.')) return undefined;
  const parts = from.split('/').slice(0, -1);
  for (const part of text.split('/')) part === '..' ? parts.pop() : part !== '.' && parts.push(part);
  const base = parts.join('/');
  if (base.startsWith('/incline/')) return { resolvedFileName: base.replace(/\.js$/, '.d.ts'), extension: ts.Extension.Dts };
  if (isDart(base) && files.has(`${base}.d.ts`)) return { resolvedFileName: `${base}.d.ts`, extension: ts.Extension.Dts };
  for (const [ending, extension] of [['', null], ['.ts', ts.Extension.Ts], ['.js', ts.Extension.Js], ['.mjs', ts.Extension.Mjs], ['.coffee.js', ts.Extension.Js]] as const) {
    const name = ending === '' && base.endsWith(COFFEE) ? `${base}.js` : base + ending;
    if (files.has(name)) return { resolvedFileName: name, extension: extension ?? (name.endsWith('.ts') ? ts.Extension.Ts : name.endsWith('.json') ? ts.Extension.Json : name.endsWith('.mjs') ? ts.Extension.Mjs : ts.Extension.Js) };
  }
  return undefined;
}

// JavaScript and CoffeeScript name no types, so they aren't asked for any.
const strict = createService({ ...shared, strict: true, noImplicitOverride: false });
const loose = createService({ ...shared, strict: false, noImplicitAny: false, strictNullChecks: false });
let isRelaxed = false;
const serviceFor = (path: string): ts.LanguageService => (path.endsWith('.ts') && !isRelaxed ? strict : loose);

const textOf = (parts: readonly ts.SymbolDisplayPart[] | undefined): string => ts.displayPartsToString(parts as ts.SymbolDisplayPart[]);
const docsOf = (parts: readonly ts.SymbolDisplayPart[] | undefined, tags: readonly ts.JSDocTagInfo[] | undefined): string =>
  [textOf(parts), ...(tags ?? []).map(({ name, text }) => (name === 'param' ? textOf(text) : `@${name} ${textOf(text)}`))].filter(Boolean).join('\n');

/** "Cannot use JSX unless the '--jsx' flag is provided", which nobody can give here. */
const JSX = 17004;

/** What is the matter with places that are only noise in a script. */
const QUIET = new Set([80001, 80005, 80006, 80007, 7016, 7043, 7044, 7045, 7046, 7047, 7050]);

const titleOf = ({ text }: { readonly text: string }): string => `Change to '${text}'`;

/** The names that were probably meant in each script, from when it was checked last. */
const corrections = new Map<string, readonly (Range & { readonly code: number; readonly edit: TextEdit; readonly wrong: string })[]>();

function check(path: string): Problem[] {
  showScripts();
  const name = nameOf(path);
  corrections.delete(path);
  if (!files.has(name)) return [];
  const service = serviceFor(path);
  const coffee = coffees.get(path);
  const head = headOf(name);
  const program = service.getProgram()!;
  const judge = new Judge(program, program.getSourceFile(name)!, path.endsWith('.ts'));
  const findings = (list: readonly ts.Diagnostic[], isGrammar = false): Finding[] => list.map(({ start = head, length = 1, code, messageText }) => {
    // Scripts can't install anything.
    const message = code === JSX ? NO_TAGS : ts.flattenDiagnosticMessageText(messageText, '\n').replace(/ Do you need to (?:install type definitions|change your target library)[\s\S]*$/, '');
    return { start, length, code, message, isGrammar };
  }).filter((each) => !QUIET.has(each.code) && each.start >= head);
  const hints = findings(service.getSuggestionDiagnostics(name).filter(({ reportsUnnecessary }) => reportsUnnecessary));
  const marks: readonly (Mark | (Omit<Mark, 'severity'> & { readonly severity: 'info' }))[] = [
    ...(coffee === undefined ? findings(service.getSyntacticDiagnostics(name), true) : []).flatMap((each) => judge.judge(each)), ...findings(service.getSemanticDiagnostics(name)).flatMap((each) => judge.judge(each)),
    ...judge.missingNames(), ...hints.map(({ start, length, code, message }) => ({ from: start, to: start + Math.max(length, 1), code, message, severity: 'info' as const })),
  ];
  const toScript = ({ from, to }: Range): Range | null => (coffee === undefined ? { from: from - head, to: to - head } : toCoffee(coffee.shadow, from - head, to - from));
  const text = coffee?.source ?? files.get(name)!.text.slice(head);
  const meant: { from: number; to: number; code: number; edit: TextEdit; wrong: string }[] = [];
  const found = marks.flatMap(({ from, to, message, code, severity, correction }): Problem[] => {
    const range = toScript({ from, to });
    if (range === null || (coffee !== undefined && !isAboutCoffee(coffee, code, message, range))) return [];
    const place = correction && toScript(correction);
    if (place) meant.push({ ...range, code, edit: { ...place, text: correction!.text }, wrong: text.slice(place.from, place.to) });
    return [{ ...range, message: coffee === undefined ? message : inCoffee(coffee.shadow.js, from - head, message), code, severity, fixable: code !== 0 || Boolean(place), ...(place && { fix: titleOf(correction!) }) }];
  });
  corrections.set(path, meant);
  const own = coffee?.mistakes.map((each): Problem => ({ ...each, code: 0, severity: 'error', fixable: false })) ?? [];
  // Some code is there twice, such as the `x` of `x ?= 1`.
  return [...own, ...found].filter((each, index, list) => list.findIndex(({ from, to, message }) => from === each.from && to === each.to && message === each.message) === index);
}

/** What TypeScript says about JavaScript that is only wrong there, or because of how CoffeeScript is written for it. */
const QUIET_IN_COFFEE = new Set([2350, 2403, 2417, 2528, 2695, 2779, 7022, 7023, 7027, 7028, 17009]);

function isAboutCoffee({ source, leftOut }: Reading, code: number, message: string, range: Range): boolean {
  // The compiler has already looked at the grammar.
  if (QUIET_IN_COFFEE.has(code) || (code > 0 && code < 2000 && code !== 1117)) return false;
  // `window?` may ask for something that isn't there.
  if (code === 2304 && source[range.to] === '?') return false;
  // A line that isn't understood may be the one that makes the name.
  const names = [...message.matchAll(/'([$\w]+)'/g)].map(([, name]) => name!);
  return !leftOut.some(({ from, to }) => (range.from < to && range.to > from) || names.some((name) => new RegExp(`(?<![$\\w])${name.replaceAll('$', '\\$')}(?![$\\w])`).test(source.slice(from, to))));
}

/** Messages in the words of CoffeeScript. */
function inCoffee(js: string, start: number, message: string): string {
  if (js.endsWith('/*in*/ ', start)) return '“in” looks for a value in a list, and this is none. “of” looks for a name in an object';
  if (js.endsWith('/*each*/ ', start)) return '“for … in” goes through a list, and this is none. “from” is for a Set, a Map and the like, and “of” for the names in an object';
  return message.replaceAll(/\bthis\.(?=[$\w])/g, '@');
}

/** Whether something is Incline's, also where a script gives it another value or body. */
function isIncline(checker: ts.TypeChecker, symbol: ts.Symbol): boolean {
  return (symbol.declarations ?? []).some((each) => {
    if (each.getSourceFile().fileName.startsWith('/incline/')) return true;
    const { parent } = each;
    if (!ts.isClassElement(each) || !ts.isClassLike(parent)) return false;
    const base = parent.heritageClauses?.find(({ token }) => token === ts.SyntaxKind.ExtendsKeyword)?.types[0];
    if (base === undefined) return false;
    const type = ts.getCombinedModifierFlags(each) & ts.ModifierFlags.Static ? checker.getTypeAtLocation(base.expression) : checker.getTypeAtLocation(base);
    const same = checker.getPropertyOfType(type, symbol.name);
    return same !== undefined && isIncline(checker, same);
  });
}

function api(path: string): Asked['api']['output'] {
  showScripts();
  const program = serviceFor(path).getProgram()!;
  const checker = program.getTypeChecker();
  const file = program.getSourceFile(nameOf(path));
  if (file === undefined) return { names: [], unread: [] };
  const coffee = coffees.get(path);
  const names = new Map<number, ApiName>();
  const visit = (node: ts.Node): void => {
    ts.forEachChild(node, visit);
    if (!ts.isIdentifier(node)) return;
    const found = checker.getSymbolAtLocation(node);
    const symbol = found !== undefined && found.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(found) : found;
    if (symbol === undefined || !isIncline(checker, symbol)) return;
    const start = node.getStart(file) - headOf(file.fileName);
    if (start < 0) return;
    const range = coffee === undefined ? { from: start, to: start + node.text.length } : toCoffee(coffee.shadow, start, node.text.length);
    // Some names are only in the JavaScript.
    if (range === null || (coffee !== undefined && coffee.source.slice(range.from, range.to) !== node.text)) return;
    const isValue = (symbol.flags & (ts.SymbolFlags.Property | ts.SymbolFlags.Accessor | ts.SymbolFlags.Method | ts.SymbolFlags.Function)) !== 0;
    const isCalled = (): boolean => checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(symbol, node)).getCallSignatures().length > 0;
    // `Random` and the like are objects, but look and are used like classes. `exposed` is for the editor, like `expose`.
    names.set(range.from, { ...range, kind: !isValue && /^[A-Z]/.test(symbol.name) ? 'class' : symbol.name === 'exposed' || isCalled() ? 'function' : 'property' });
  };
  visit(file);
  return { names: [...names.values()].sort((a, b) => a.from - b.from), unread: coffee?.leftOut ?? [] };
}

function fieldDocs(path: string, names: readonly string[]): Readonly<Record<string, string>> {
  showScripts();
  const program = serviceFor(path).getProgram()!;
  const checker = program.getTypeChecker();
  const file = program.getSourceFile(nameOf(path));
  const script = file && checker.getSymbolAtLocation(file)?.exports?.get(ts.InternalSymbolName.Default);
  if (script === undefined) return {};
  const node = checker.getDeclaredTypeOfSymbol(script.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(script) : script);
  return Object.fromEntries(names.map((name) => [name, textOf(node.getProperty(name)?.getDocumentationComment(checker)).trim()]).filter(([, docs]) => docs !== ''));
}

const preferences: ts.UserPreferences = { includeCompletionsForModuleExports: true, includeCompletionsWithInsertText: true, includeCompletionsWithClassMemberSnippets: true, includeCompletionsWithSnippetText: false, importModuleSpecifierPreference: 'shortest', importModuleSpecifierEnding: 'minimal', quotePreference: 'single', allowIncompleteCompletions: true };

/** Nothing of Incline has to be imported. If it has no such name here, the script has one of its own. */
const isOfIncline = (source: string | undefined, file: string | undefined): boolean => source === 'incline' || /^\/incline\//.test(file ?? source ?? '');

type Entries = { list: Completion[]; isMember: boolean };

function entriesAt(path: string, name: string, at: number): Entries {
  const found = serviceFor(path).getCompletionsAtPosition(name, at + headOf(name), preferences);
  // TypeScript also offers every word of a file with JavaScript as a "warning", and the head has many.
  const list = (found?.entries ?? []).filter(({ name: each, kind, source, data }) => !each.startsWith('__tri') && !isOfIncline(source, data?.fileName) && !(kind === 'warning' && incline.has(each))).map(({ name: each, kind, sortText, insertText, source, data }): Completion => ({
    name: each, kind: (kind === 'alias' && incline.get(each)?.kind) || kind, sort: sortText, ...(insertText !== undefined && insertText !== each && { insert: insertText }), ...(source !== undefined && { source, data }),
  }));
  return { list, isMember: found?.isMemberCompletion ?? false };
}

function complete(path: string, at: number): Entries {
  showScripts();
  const coffee = coffees.get(path);
  const { list, isMember } = coffee === undefined ? entriesAt(path, nameOf(path), at) : completeCoffee(path, coffee.source, at);
  return { list: list.slice(0, 1200), isMember };
}

const COFFEE_WORDS = 'and await break by catch class continue debugger default delete do else export extends false finally for from if import in instanceof is isnt loop new no not null of off on or own return super switch then this throw true try typeof undefined unless until when while yes yield'.split(' ');

function completeCoffee(path: string, source: string, at: number): Entries {
  const { key, value } = cursorsAt(source, at, isJavaScript);
  const ask = (cursor: Cursor | null): Entries => {
    if (cursor === null) return { list: [], isMember: false };
    showCursor(path, cursor);
    return entriesAt(path, nameOf(path), cursor.at);
  };
  const names = ask(key);
  if (key !== null) names.list = names.list.filter(({ kind }) => kind !== 'keyword').map((each) => (each.kind === 'method' ? asMethod(path, key.at, each) : each));
  if (key?.isName && names.list.length > 0) return names;
  const values = ask(value);
  // In JavaScript that has no types, TypeScript offers every word of the file.
  const known = values.list.filter(({ kind }) => kind !== 'warning');
  const isGlobal = !values.isMember && known.some(({ kind }) => kind === 'keyword');
  const list = (known.length > 0 ? known : values.list).flatMap(coffeeEntry);
  const own = new Set([...names.list, ...list].map(({ name }) => name));
  return { list: [...names.list, ...list, ...(isGlobal ? COFFEE_WORDS.filter((word) => !own.has(word)).map((word) => ({ name: word, kind: 'keyword', sort: '15' })) : [])], isMember: values.isMember };
}

/** An offer of TypeScript as CoffeeScript, if it is one there. */
function coffeeEntry(entry: Completion): Completion[] {
  const { name, kind, insert } = entry;
  if (kind === 'keyword') return [];
  if (insert === undefined || /^(?:\?\.|\[|['"])/.test(insert)) return [entry];
  if (insert.startsWith('this.')) return [{ ...entry, insert: `@${insert.slice(5)}` }];
  const { insert: _none, ...plain } = entry;
  return name.includes(' ') ? [] : [plain];
}

/** A method of the class above as the start of one here, with its parameters. */
function asMethod(path: string, at: number, entry: Completion): Completion {
  const program = serviceFor(path).getProgram()!;
  let node: ts.Node = program.getSourceFile(nameOf(path))!;
  const place = at + headOf(nameOf(path));
  for (let next: ts.Node | undefined = node; next !== undefined;) { node = next; next = ts.forEachChild(node, (child) => (child.pos < place && place <= child.end ? child : undefined)); }
  while (!ts.isClassLike(node) && !ts.isSourceFile(node)) node = node.parent;
  if (!ts.isClassLike(node)) return entry;
  const method = program.getTypeChecker().getTypeAtLocation(node).getProperty(entry.name)?.valueDeclaration;
  if (method === undefined || !ts.isMethodDeclaration(method)) return entry;
  const parameters = method.parameters.map(({ name }) => name.getText());
  return { ...entry, insert: `${entry.name}: ${parameters.length > 0 ? `(${parameters.join(', ')}) ` : ''}->\n  ` };
}

function details(path: string, at: number, name: string, source?: string, data?: unknown): { signature: string; docs: string; edits: readonly TextEdit[] } | null {
  showScripts();
  const coffee = coffees.get(path);
  const ask = (cursor: number): ts.CompletionEntryDetails | undefined => serviceFor(path).getCompletionEntryDetails(nameOf(path), cursor + headOf(nameOf(path)), name, {}, source, preferences, data as ts.CompletionEntryData | undefined);
  const answer = (found: ts.CompletionEntryDetails, cursor: Cursor | null): { signature: string; docs: string; edits: readonly TextEdit[] } => {
    const changes = (found.codeActions ?? []).flatMap((each) => each.changes).filter(({ fileName }) => fileName === nameOf(path)).flatMap(({ textChanges }) => textChanges);
    const edits = cursor === null ? plainEdits(path, changes) : coffeeEdits(path, coffee!.source, cursor.js, changes, cursor.toSource) ?? [];
    const signature = signatureOf(found.displayParts);
    return { signature: cursor === null ? signature : asCoffee(signature), docs: docsOf(found.documentation, found.tags), edits };
  };
  if (coffee === undefined) {
    const found = ask(at);
    return found === undefined ? null : answer(found, null);
  }
  const { key, value } = cursorsAt(coffee.source, at, isJavaScript);
  for (const cursor of [key, value]) {
    if (cursor === null) continue;
    showCursor(path, cursor);
    const found = ask(cursor.at);
    if (found !== undefined) return answer(found, cursor);
  }
  return COFFEE_WORDS.includes(name) ? { signature: name, docs: '', edits: [] } : null;
}

/** What something is. That the names of Incline are imported is nothing that a script has to do with. */
function signatureOf(parts: readonly ts.SymbolDisplayPart[] | undefined): string {
  const text = textOf(parts);
  const name = /\nimport ([$\w]+)$/.exec(text)?.[1];
  return name !== undefined && incline.has(name) ? text.replace(/\nimport [$\w]+$/, '').replaceAll(/^\(alias\) /gm, '') : text;
}

const isImport = (code: string): boolean => /^\s*import\s/.test(code);

function plainEdits(path: string, changes: readonly ts.TextChange[]): TextEdit[] {
  const head = headOf(nameOf(path));
  return changes.flatMap(({ span, newText }): TextEdit[] => {
    const from = span.start - head;
    if (from >= 0 && !(from === 0 && isImport(newText))) return [{ from, to: from + span.length, text: newText }];
    // The first import of a script comes behind the head for TypeScript.
    if (!isImport(newText)) return [];
    const text = files.get(nameOf(path))!.text.slice(head);
    return [{ from: 0, to: 0, text: `${newText.trim()}\n${/^(?:\s*(?:\n|$)|import\s)/.test(text) ? '' : '\n'}` }];
  });
}

/** Changes of the JavaScript as changes of the CoffeeScript, or null if they can't be. */
function coffeeEdits(path: string, source: string, js: string, changes: readonly ts.TextChange[], toSource: Cursor['toSource']): TextEdit[] | null {
  const edits = changes.map(({ span: { start: place, length }, newText }): TextEdit | null => {
    const start = place - headOf(nameOf(path));
    if (isImport(newText)) {
      const line = newText.trim().replace(/;$/, '');
      // Behind the last import, or else at the start, below comments.
      const [last] = [...js.slice(0, Math.max(start, 0)).matchAll(/^import [^;]*;/gm)].slice(-1);
      const after = last && toSource(last.index, last[0].length);
      if (after) return { from: after.to, to: after.to, text: `\n${line}` };
      const top = /^(?:#(?!##).*\n)*/.exec(source)![0].length;
      return { from: top, to: top, text: `${line}\n${/^\s*(?:\n|$)/.test(source.slice(top)) ? '' : '\n'}` };
    }
    const text = newText.replace(/^this\./, '@');
    const range = start < 0 ? null : toSource(start, length);
    return range === null || !/^(?:@?[$\w]+|await |[$\w\s,{}]*,[$\w\s,{}]*)$/.test(text) ? null : { ...range, text };
  });
  return edits.some((each) => each === null) ? null : (edits as TextEdit[]);
}

/** TypeScript's words for what something is, without those that CoffeeScript doesn't have. */
const asCoffee = (signature: string): string => signature.replace(/^(?:\(local var\)|var|let|const) /, '(variable) ');

/** The place in the file that the service knows, and the way back. */
function locate(path: string, at: number): { name: string; at: number; back: (start: number, length: number) => { from: number; to: number } } | null {
  showScripts();
  const coffee = coffees.get(path);
  const head = headOf(nameOf(path));
  const dart = darts.get(path);
  if (dart !== undefined) {
    const place = dart.places.find((each) => each.at <= at && at <= each.at + each.to - each.from);
    return place === undefined ? null : { name: nameOf(path), at: head + place.from + at - place.at, back: (_, length) => ({ from: place.at, to: place.at + length }) };
  }
  if (coffee === undefined) return { name: nameOf(path), at: at + head, back: (start, length) => ({ from: start - head, to: start - head + length }) };
  const inJs = toJs(coffee.shadow, at);
  return inJs === null ? null : { name: nameOf(path), at: inJs + head, back: (start, length) => toCoffee(coffee.shadow, start - head, length) ?? { from: at, to: at + 1 } };
}

function hover(path: string, at: number): Hover | null {
  const place = locate(path, at);
  const info = place && serviceFor(path).getQuickInfoAtPosition(place.name, place.at);
  if (!info) return null;
  const signature = isCoffee(path) ? asCoffee(signatureOf(info.displayParts)) : signatureOf(info.displayParts);
  // Things such as `Audio` have a type without a name, so its members come without one.
  const [, owner] = /([$\w]+)\.$/.exec(files.get(place!.name)!.text.slice(0, info.textSpan.start)) ?? [];
  return { ...place!.back(info.textSpan.start, info.textSpan.length), signature: owner !== undefined && incline.has(owner) ? signature.replace(/^(\((?:method|property)\) )(?=[$\w]+[(<:?])/, `$1${owner}.`) : signature, docs: docsOf(info.documentation, info.tags?.filter(({ name }) => name !== 'param')), parts: partsOf(serviceFor(path).getProgram()!, place!.name, place!.at) };
}

/** What comments say about each thing that a call takes, and about the settings in those that hold several. */
function partsOf(program: ts.Program, name: string, at: number): readonly Part[] {
  const checker = program.getTypeChecker();
  const file = program.getSourceFile(name)!;
  const deepest = (node: ts.Node): ts.Node => ts.forEachChild(node, (each) => (each.getStart(file) <= at && at <= each.end ? deepest(each) : undefined)) ?? node;
  const node = deepest(file);
  const symbol = checker.getSymbolAtLocation(node);
  if (symbol === undefined) return [];
  const callee = ts.isPropertyAccessExpression(node.parent) && node.parent.name === node ? node.parent : node;
  const call = ts.isCallExpression(callee.parent) && callee.parent.expression === callee ? checker.getResolvedSignature(callee.parent) : undefined;
  const signature = call ?? checker.getTypeOfSymbolAtLocation(symbol, node).getCallSignatures()[0];
  const docsOfSymbol = (each: ts.Symbol): string => textOf(each.getDocumentationComment(checker));
  return (signature?.getParameters() ?? []).flatMap((each): Part[] => {
    const type = checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(each, node));
    const [made] = type.getSymbol()?.declarations ?? [];
    const isSettings = made !== undefined && made.getSourceFile().fileName.startsWith('/incline/') && ts.isInterfaceDeclaration(made) && type.getProperties().some(({ flags }) => (flags & ts.SymbolFlags.Optional) !== 0);
    return [{ name: each.name, docs: docsOfSymbol(each) }, ...(isSettings ? type.getProperties().map((own) => ({ name: `${each.name}.${own.name}`, docs: docsOfSymbol(own) })) : [])];
  }).filter(({ docs }) => docs !== '');
}

function toFound(fileName: string, { start: place, length }: ts.TextSpan): Found | null {
  const head = headOf(fileName);
  const start = place - head;
  if (start < 0) return null;
  if (fileName.startsWith('/incline/')) return { path: fileName.slice(1), from: start, to: start + length, line: placeAt(files.get(fileName)!.text, start).line + 1, text: '' };
  if (!fileName.startsWith(ROOT)) return null;
  const path = pathOf(fileName);
  const coffee = coffees.get(path);
  const dart = darts.get(path);
  const at = dart?.places.find(({ from, to }) => from <= start && start <= to)?.at;
  if (dart !== undefined && at === undefined) return null;
  const range = dart !== undefined ? { from: at!, to: at! + length } : coffee === undefined ? { from: start, to: start + length } : toCoffee(coffee.shadow, start, length);
  if (range === null) return null;
  const text = dart?.source ?? coffee?.source ?? files.get(fileName)!.text.slice(head);
  const { line } = placeAt(text, range.from);
  return { path, ...range, line: line + 1, text: text.split('\n')[line]!.trim() };
}

function definition(path: string, at: number): Definition[] {
  const place = locate(path, at);
  const found = place && serviceFor(path).getDefinitionAtPosition(place.name, place.at);
  return (found ?? []).map(({ fileName, textSpan }) => toFound(fileName, textSpan)).filter((each) => each !== null).filter((each, index, list) => list.findIndex((other) => isSame(each, other)) === index);
}

const isSame = (a: Found, b: Found): boolean => a.path === b.path && a.from === b.from;

function references(path: string, at: number): Found[] {
  const place = locate(path, at);
  const found = place && serviceFor(path).getReferencesAtPosition(place.name, place.at);
  return (found ?? []).map(({ fileName, textSpan }) => toFound(fileName, textSpan)).filter((each) => each !== null && !each.path.startsWith('incline/')).filter((each, index, list) => list.findIndex((other) => isSame(each!, other!)) === index) as Found[];
}

function signature(path: string, at: number): Signature | null {
  showScripts();
  const coffee = coffees.get(path);
  const cursor = coffee && cursorsAt(coffee.source, at, isJavaScript).value;
  if (cursor) showCursor(path, cursor);
  const help = cursor === null ? undefined : serviceFor(path).getSignatureHelpItems(nameOf(path), (cursor?.at ?? at) + headOf(nameOf(path)), {});
  const item = help?.items[help.selectedItemIndex];
  if (!help || item === undefined) return null;
  const active = Math.min(help.argumentIndex, item.parameters.length - 1);
  return {
    before: textOf(item.prefixDisplayParts), parameters: item.parameters.map((each) => textOf(each.displayParts)), after: textOf(item.suffixDisplayParts), active,
    docs: [textOf(item.documentation), textOf(item.parameters[active]?.documentation)].filter(Boolean).join('\n'),
  };
}

/** The names of what a function takes, whose own name ends at `at`. */
function takenAt(text: string, at: number): string[] {
  const names: string[] = [];
  let depth = 0;
  for (const [each] of text.slice(at, at + 2000).matchAll(/\/\*[\s\S]*?\*\/|=>|[([{<>}\])]|,|[$\w]+/g)) {
    if (each === '=>' || each!.startsWith('/*')) continue;
    if ('([{<'.includes(each)) { if ((depth += 1) === 1 && each === '(') names.push(''); } else if (')]}>'.includes(each)) { if ((depth -= 1) === 0 && each === ')') break; }
    else if (depth === 1 && names.length > 0) { if (each === ',') names.push(''); else names[names.length - 1] ||= each; }
  }
  return names.filter((each) => each !== '');
}

/** Stands for a line without anything while TypeScript writes a script anew, since it leaves those out. */
const EMPTY_LINE = '//#empty';

function inLanguage(path: string, to: 'js' | 'ts'): string | null {
  showScripts();
  const name = nameOf(path);
  const text = coffees.get(path)?.source ?? files.get(name)?.text.slice(headOf(name));
  if (text === undefined) return null;
  if (isCoffee(path)) {
    try { return CoffeeScript.compile(text, { bare: true }); } catch { return null; }
  }
  if (to === 'ts') return text;
  const { outputText, diagnostics } = ts.transpileModule(text.replaceAll(/^[ \t]*$/gm, EMPTY_LINE), { reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true, removeComments: false } });
  return (diagnostics ?? []).length > 0 ? null : `${outputText.replaceAll(new RegExp(`^[ \\t]*${EMPTY_LINE}$`, 'gm'), '').trimEnd()}\n`;
}

function outline(path: string): OutlineEntry[] {
  showScripts();
  const name = nameOf(path);
  const head = headOf(name);
  const text = files.get(name)?.text.slice(head);
  if (text === undefined) return [];
  const coffee = coffees.get(path);
  const entries: OutlineEntry[] = [];
  const visit = (node: ts.NavigationTree, depth: number): void => {
    for (const each of node.childItems ?? []) {
      const span = each.nameSpan ?? each.spans[0];
      if (span === undefined || each.kind === 'alias') continue;
      const from = coffee === undefined ? span.start - head : toCoffee(coffee.shadow, span.start - head, span.length)?.from;
      if (from !== undefined && from >= 0 && !entries.some((other) => other.from === from)) entries.push({ name: each.text, kind: each.kind, depth, line: placeAt(coffee?.source ?? text, from).line + 1, from, ...(['method', 'function', 'constructor'].includes(each.kind) && { takes: takenAt(text, span.start - head + span.length) }) });
      if (depth < 1 && ['class', 'interface', 'enum'].includes(each.kind)) visit(each, depth + 1);
    }
  };
  visit(serviceFor(path).getNavigationTree(name), 0);
  return entries.sort((a, b) => a.from - b.from);
}

const style: ts.FormatCodeSettings = { ...ts.getDefaultFormatCodeSettings('\n'), indentSize: 2, tabSize: 2, convertTabsToSpaces: true, semicolons: ts.SemicolonPreference.Ignore, trimTrailingWhitespace: true };

function format(path: string): TextEdit[] | null {
  if (isCoffee(path)) return formatCoffee(coffees.get(path)?.source ?? '');
  return plainEdits(path, serviceFor(path).getFormattingEditsForDocument(nameOf(path), style));
}

/** For scripts in Dart, which call Incline in the same way. */
function texts({ code, at }: Asked['texts']['input'][0]): readonly Completion[] {
  const path = 'scripts/dart-call.ts';
  putScript(nameOf(path), code);
  try {
    return entriesAt(path, nameOf(path), at).list.filter(({ kind }) => kind === 'string');
  } finally {
    files.delete(nameOf(path));
    version += 1;
  }
}

function fixes(path: string, from: number, to: number, code: number | string): Fix[] {
  showScripts();
  const name = nameOf(path);
  const coffee = coffees.get(path);
  const text = coffee?.source ?? files.get(name)?.text.slice(headOf(name)) ?? '';
  const own = (corrections.get(path) ?? []).filter((each) => each.from === from && each.to === to && each.code === code && text.slice(each.edit.from, each.edit.to) === each.wrong).map(({ edit }): Fix => ({ title: titleOf(edit), edits: [edit] }));
  const range = coffee === undefined ? { from, to } : rangeInJs(coffee.shadow, { from, to });
  if (range === null || typeof code !== 'number' || code === 0) return own;
  const others = serviceFor(path).getCodeFixesAtPosition(name, range.from + headOf(name), range.to + headOf(name), [code], style, preferences)
    .filter(({ changes }) => changes.every(({ fileName }) => fileName === name))
    .flatMap(({ description, changes }): Fix[] => {
      const all = changes.flatMap(({ textChanges }) => textChanges);
      if (coffee === undefined) return [{ title: description, edits: plainEdits(path, all) }];
      const edits = coffeeEdits(path, coffee.source, coffee.shadow.js, all, (start, length) => toCoffee(coffee.shadow, start, length));
      return edits === null ? [] : [{ title: description.replaceAll('this.', '@'), edits }];
    });
  // TypeScript also corrects some of the names.
  return [...own, ...others.filter(({ edits }) => !own.some((each) => JSON.stringify(each.edits) === JSON.stringify(edits)))].slice(0, 6);
}

function update(changed: Readonly<Record<string, string | null>>): void {
  for (const [path, text] of Object.entries(changed)) {
    if (text === null) {
      files.delete(nameOf(path));
      coffees.delete(path);
      darts.delete(path);
      version += 1;
    } else if (isCoffee(path)) setCoffee(path, text);
    else if (isDart(path)) darts.set(path, { source: text, places: [] });
    else if (isScript(path)) putScript(nameOf(path), text);
    else put(nameOf(path), text);
  }
  isDartNew ||= darts.size > 0;
}

export const answers: { readonly [K in keyof Asked]: (...input: Asked[K]['input']) => Asked[K]['output'] } = {
  start: (types) => {
    for (const [name, text] of Object.entries(types)) {
      put(`/${name}`, text);
      if (/^incline\/.*\.d\.ts$/.test(name)) for (const [each, about] of namesIn(text)) incline.set(each, about);
    }
    put(HELPERS_FILE, HELPERS);
    return null;
  },
  update: (changed, relaxed = false) => { isRelaxed = relaxed; update(changed); return null; },
  warm: () => {
    const scripts = { 'scripts/a.ts': 'export default class A extends Node2D {\n  @expose speed = 1;\n\n  override onUpdate(dt: number) {\n    this.rotation += this.speed * dt;\n  }\n}\n', 'scripts/b.coffee': 'export default class B extends Node2D\n  onUpdate: (dt) ->\n    @rotation += dt\n' };
    update(scripts);
    for (const path of Object.keys(scripts)) { check(path); api(path); outline(path); }
    return answers.clear();
  },
  /** Another project. */
  clear: () => { for (const name of [...files.keys()]) if (name.startsWith(ROOT)) files.delete(name); coffees.clear(); darts.clear(); corrections.clear(); version += 1; return null; },
  startDart: (text) => { library = dartLibrary(text); isDartNew = true; return null; },
  describeForDart,
  check, complete, details, api, fieldDocs, texts, hover, definition, references, signature, outline, format, fixes, inLanguage,
  typeFile: (name) => files.get(`/${name}`)?.text ?? null,
};
