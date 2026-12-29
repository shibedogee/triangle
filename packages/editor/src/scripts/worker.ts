/** Knows what scripts mean: TypeScript's language service for all three languages, in a worker so that typing never waits for it. */
import CoffeeScript from 'coffeescript';
import ts from 'typescript-js';
import type { Answer, Asked, Completion, Definition, Fix, Found, Hover, OutlineEntry, Problem, Signature, TextEdit } from './protocol.ts';

const ROOT = '/project/';
const COFFEE = '.coffee';
/** Stands where the cursor is while CoffeeScript is compiled. It also makes a line that ends in a dot complete. */
const MARK = '__tri__';

interface File { text: string; version: number }
interface Segment { readonly line: number; readonly column: number; readonly sourceLine: number; readonly sourceColumn: number }
interface Coffee { readonly source: string; readonly js: string; readonly segments: readonly Segment[]; readonly error: Problem | null }
interface CompileError extends Error { readonly location?: { first_line: number; first_column: number; last_line: number; last_column: number } }

const files = new Map<string, File>();
const coffees = new Map<string, Coffee>();
let version = 0;

const isCoffee = (path: string): boolean => path.endsWith(COFFEE);
/** What the service calls a script. CoffeeScript is asked about as the JavaScript that it becomes. */
const nameOf = (path: string): string => ROOT + path + (isCoffee(path) ? '.js' : '');
const pathOf = (name: string): string => name.slice(ROOT.length).replace(/\.coffee\.js$/, COFFEE);

function put(name: string, text: string): void {
  if (files.get(name)?.text !== text) files.set(name, { text, version: (version += 1) });
}

// CoffeeScript

interface Compiled { readonly js: string; readonly sourceMap: { readonly lines: readonly ({ readonly columns: readonly (Segment | undefined)[] } | undefined)[] } }
const compile = (source: string): Compiled => (CoffeeScript as unknown as { compile: (source: string, options: object) => Compiled }).compile(source, { bare: true, header: false, sourceMap: true });

function setCoffee(path: string, source: string): void {
  const before = coffees.get(path);
  if (before?.source === source) return;
  try {
    const { js, sourceMap } = compile(source);
    const segments = sourceMap.lines.flatMap((line) => line?.columns.filter((each) => each !== undefined) ?? []);
    coffees.set(path, { source, js, segments, error: null });
    put(nameOf(path), js);
  } catch (error) {
    const { message, location } = error as CompileError;
    const from = location === undefined ? 0 : offsetAt(source, location.first_line, location.first_column);
    const to = location === undefined ? source.length : offsetAt(source, location.last_line, location.last_column + 1);
    // The last code that was right goes on answering questions.
    coffees.set(path, { source, js: before?.js ?? '', segments: before?.segments ?? [], error: { from, to: Math.max(to, from + 1), message, code: 0, severity: 'error', fixable: false } });
    if (!files.has(nameOf(path))) put(nameOf(path), 'export default class {}\n');
  }
}

const offsetAt = (text: string, line: number, column: number): number => {
  let at = 0;
  for (let each = 0; each < line; each++) {
    const next = text.indexOf('\n', at);
    if (next < 0) return text.length;
    at = next + 1;
  }
  return Math.min(at + column, text.length);
};
const placeAt = (text: string, at: number): { line: number; column: number } => {
  const before = text.slice(0, at);
  return { line: before.split('\n').length - 1, column: at - before.lastIndexOf('\n') - 1 };
};

/** From the JavaScript back to the CoffeeScript, as the word that is there. */
function toCoffee({ source, js, segments }: Coffee, at: number): { from: number; to: number } | null {
  const { line, column } = placeAt(js, at);
  const segment = segments.findLast((each) => each.line === line && each.column <= column);
  if (segment === undefined) return null;
  let from = offsetAt(source, segment.sourceLine, segment.sourceColumn);
  const word = /^[\w$]+/.exec(js.slice(at))?.[0];
  if (word !== undefined) {
    // Segments begin at expressions, so the word may come some letters later.
    const end = source.indexOf('\n', from);
    const found = source.slice(from, end < 0 ? undefined : end).search(new RegExp(`(?<![\\w$])${word.replaceAll('$', '\\$')}(?![\\w$])`));
    if (found > 0) from += found;
  }
  const length = /^@?[\w$]+/.exec(source.slice(from))?.[0].length ?? 1;
  return { from, to: from + length };
}

/** From the CoffeeScript to the same word in the JavaScript. */
function toJs({ source, js, segments }: Coffee, at: number): number | null {
  let from = at;
  while (from > 0 && /[\w$]/.test(source[from - 1]!)) from -= 1;
  const word = /^[\w$]+/.exec(source.slice(from))?.[0];
  if (word === undefined) return null;
  const { line, column } = placeAt(source, from);
  const near = segments.filter((each) => each.sourceLine === line && each.sourceColumn <= column).sort((a, b) => b.sourceColumn - a.sourceColumn);
  const pattern = new RegExp(`(?<![\\w$])${word.replaceAll('$', '\\$')}(?![\\w$])`);
  for (const segment of near) {
    const start = offsetAt(js, segment.line, segment.column);
    const found = js.slice(start, start + 200).search(pattern);
    if (found >= 0) return start + found;
  }
  return null;
}

/** Compiles with a mark at the cursor, and says where the mark is in the result. */
function coffeeAt(path: string, source: string, at: number): { name: string; at: number } | null {
  const before = source.slice(0, at);
  const lineStart = before.lastIndexOf('\n') + 1;
  const lineEnd = source.indexOf('\n', at);
  const rest = lineEnd < 0 ? '' : source.slice(lineEnd);
  const line = source.slice(lineStart, at);
  const indent = /^\s*/.exec(line)![0];
  const expression = /[@\w$.?]*$/.exec(line)![0];
  // If the whole doesn't compile, the line keeps only what is before the cursor.
  for (const text of [before + MARK + source.slice(at), before + MARK + rest, `${source.slice(0, lineStart)}${indent}${expression}${MARK}${rest}`, `${source.slice(0, lineStart)}${indent}${expression}${MARK}\n`]) {
    try {
      const { js } = compile(text);
      const found = js.indexOf(MARK);
      if (found < 0) continue;
      const name = `${ROOT}${path}.cursor.js`;
      put(name, js.slice(0, found) + js.slice(found + MARK.length));
      return { name, at: found };
    } catch { /* The next one is simpler. */ }
  }
  return null;
}

// TypeScript

const shared: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, moduleDetection: ts.ModuleDetectionKind.Force,
  lib: ['lib.es2024.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts', 'lib.esnext.decorators.d.ts'], types: [], paths: { incline: ['/incline/index.d.ts'] }, allowJs: true, checkJs: true, allowImportingTsExtensions: true, noEmit: true, resolveJsonModule: true, skipLibCheck: true, useDefineForClassFields: true,
};
const registry = ts.createDocumentRegistry();

function createService(options: ts.CompilerOptions): ts.LanguageService {
  const host: ts.LanguageServiceHost = {
    getCompilationSettings: () => options,
    getScriptFileNames: () => [...files.keys()].filter((name) => name.startsWith(ROOT)),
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
  for (const [ending, extension] of [['', null], ['.ts', ts.Extension.Ts], ['.js', ts.Extension.Js], ['.mjs', ts.Extension.Mjs], ['.coffee.js', ts.Extension.Js]] as const) {
    const name = ending === '' && base.endsWith(COFFEE) ? `${base}.js` : base + ending;
    if (files.has(name)) return { resolvedFileName: name, extension: extension ?? (name.endsWith('.ts') ? ts.Extension.Ts : name.endsWith('.json') ? ts.Extension.Json : name.endsWith('.mjs') ? ts.Extension.Mjs : ts.Extension.Js) };
  }
  return undefined;
}

// JavaScript and CoffeeScript name no types, so they aren't asked for any.
const strict = createService({ ...shared, strict: true, noImplicitOverride: false });
const loose = createService({ ...shared, strict: false, noImplicitAny: false, strictNullChecks: false });
const serviceFor = (path: string): ts.LanguageService => (path.endsWith('.ts') ? strict : loose);

const textOf = (parts: readonly ts.SymbolDisplayPart[] | undefined): string => ts.displayPartsToString(parts as ts.SymbolDisplayPart[]);
const docsOf = (parts: readonly ts.SymbolDisplayPart[] | undefined, tags: readonly ts.JSDocTagInfo[] | undefined): string =>
  [textOf(parts), ...(tags ?? []).map(({ name, text }) => (name === 'param' ? textOf(text) : `@${name} ${textOf(text)}`))].filter(Boolean).join('\n');

/** What is the matter with places that are only noise in a script. */
const QUIET = new Set([80001, 80005, 80006, 80007, 7016, 7043, 7044, 7045, 7046, 7047, 7050]);

function check(path: string): Problem[] {
  const coffee = coffees.get(path);
  if (coffee?.error) return [coffee.error];
  const name = nameOf(path);
  const service = serviceFor(path);
  if (!files.has(name)) return [];
  const { js = '' } = coffee ?? {};
  // `interval: 2` in a CoffeeScript class is a line `Class.prototype.interval = 2`, which TypeScript doesn't know as a field.
  const own = new Set([...js.matchAll(/\.prototype\.([\w$]+) = /g)].map(([, field]) => field));
  const all = [...service.getSyntacticDiagnostics(name), ...service.getSemanticDiagnostics(name), ...service.getSuggestionDiagnostics(name).filter(({ reportsUnnecessary }) => reportsUnnecessary && coffee === undefined)];
  return all.flatMap(({ start = 0, length = 1, messageText, code, category }): Problem[] => {
    if (QUIET.has(code)) return [];
    const message = ts.flattenDiagnosticMessageText(messageText, '\n');
    if (coffee !== undefined && (code === 2339 || code === 2551) && own.has(/Property '([^']+)'/.exec(message)?.[1])) return [];
    const range = coffee === undefined ? { from: start, to: start + Math.max(length, 1) } : toCoffee(coffee, start);
    if (range === null) return [];
    return [{ ...range, message, code, severity: category === ts.DiagnosticCategory.Error ? 'error' : category === ts.DiagnosticCategory.Warning ? 'warning' : 'info', fixable: coffee === undefined }];
  });
}

const preferences: ts.UserPreferences = { includeCompletionsForModuleExports: true, includeCompletionsWithInsertText: true, includeCompletionsWithClassMemberSnippets: true, includeCompletionsWithSnippetText: false, importModuleSpecifierPreference: 'shortest', importModuleSpecifierEnding: 'minimal', quotePreference: 'single', allowIncompleteCompletions: true };

/** Everything of Incline is imported from its index. */
const isInside = (file: string | undefined): boolean => file !== undefined && /^\/incline\/(?!index)/.test(file);

function complete(path: string, at: number): { list: Completion[]; isMember: boolean } {
  const coffee = coffees.get(path);
  const place = coffee === undefined ? { name: nameOf(path), at } : coffeeAt(path, coffee.source, at);
  if (place === null) return { list: [], isMember: false };
  const found = serviceFor(path).getCompletionsAtPosition(place.name, place.at, coffee === undefined ? preferences : { ...preferences, includeCompletionsForModuleExports: false, includeCompletionsWithClassMemberSnippets: false });
  const list = (found?.entries ?? []).filter(({ name, source, data }) => !name.startsWith('__tri') && !name.startsWith('_ref') && !isInside(data?.fileName ?? source)).map(({ name, kind, sortText, insertText, source, data }) => ({
    name, kind, sort: sortText, ...(insertText !== undefined && insertText !== name && coffee === undefined && { insert: insertText }), ...(source !== undefined && { source, data }),
  }));
  return { list: list.slice(0, 1200), isMember: found?.isMemberCompletion ?? false };
}

function details(path: string, at: number, name: string, source?: string, data?: unknown): { signature: string; docs: string; edits: readonly TextEdit[] } | null {
  const coffee = coffees.get(path);
  const place = coffee === undefined ? { name: nameOf(path), at } : { name: `${ROOT}${path}.cursor.js`, at: coffeeAt(path, coffee.source, at)?.at ?? 0 };
  const found = serviceFor(path).getCompletionEntryDetails(place.name, place.at, name, {}, source, preferences, data as ts.CompletionEntryData | undefined);
  if (found === undefined) return null;
  const edits = (found.codeActions ?? []).flatMap(({ changes }) => changes).filter(({ fileName }) => fileName === place.name).flatMap(({ textChanges }) => textChanges.map(({ span, newText }) => ({ from: span.start, to: span.start + span.length, text: newText })));
  return { signature: textOf(found.displayParts), docs: docsOf(found.documentation, found.tags), edits: coffee === undefined ? edits : [] };
}

/** The place in the file that the service knows, and the way back. */
function locate(path: string, at: number): { name: string; at: number; back: (start: number, length: number) => { from: number; to: number } } | null {
  const coffee = coffees.get(path);
  if (coffee === undefined) return { name: nameOf(path), at, back: (start, length) => ({ from: start, to: start + length }) };
  const inJs = toJs(coffee, at);
  return inJs === null ? null : { name: nameOf(path), at: inJs, back: (start, length) => toCoffee(coffee, start) ?? { from: at, to: at + length } };
}

function hover(path: string, at: number): Hover | null {
  const place = locate(path, at);
  const info = place && serviceFor(path).getQuickInfoAtPosition(place.name, place.at);
  if (!info) return null;
  return { ...place!.back(info.textSpan.start, info.textSpan.length), signature: textOf(info.displayParts), docs: docsOf(info.documentation, info.tags) };
}

function toFound(fileName: string, { start, length }: ts.TextSpan): Found | null {
  if (fileName.startsWith('/incline/')) return { path: fileName.slice(1), from: start, to: start + length, line: placeAt(files.get(fileName)!.text, start).line + 1, text: '' };
  if (!fileName.startsWith(ROOT) || fileName.endsWith('.cursor.js')) return null;
  const path = pathOf(fileName);
  const coffee = coffees.get(path);
  const range = coffee === undefined ? { from: start, to: start + length } : toCoffee(coffee, start);
  if (range === null) return null;
  const text = coffee?.source ?? files.get(fileName)!.text;
  const { line } = placeAt(text, range.from);
  return { path, ...range, line: line + 1, text: text.split('\n')[line]!.trim() };
}

function definition(path: string, at: number): Definition[] {
  const place = locate(path, at);
  const found = place && serviceFor(path).getDefinitionAtPosition(place.name, place.at);
  return (found ?? []).map(({ fileName, textSpan }) => toFound(fileName, textSpan)).filter((each) => each !== null);
}

function references(path: string, at: number): Found[] {
  const place = locate(path, at);
  const found = place && serviceFor(path).getReferencesAtPosition(place.name, place.at);
  return (found ?? []).map(({ fileName, textSpan }) => toFound(fileName, textSpan)).filter((each) => each !== null && !each.path.startsWith('incline/')) as Found[];
}

function signature(path: string, at: number): Signature | null {
  const coffee = coffees.get(path);
  const place = coffee === undefined ? { name: nameOf(path), at } : coffeeAt(path, coffee.source, at);
  const help = place && serviceFor(path).getSignatureHelpItems(place.name, place.at, {});
  const item = help?.items[help.selectedItemIndex];
  if (!help || item === undefined) return null;
  const active = Math.min(help.argumentIndex, item.parameters.length - 1);
  return {
    before: textOf(item.prefixDisplayParts), parameters: item.parameters.map((each) => textOf(each.displayParts)), after: textOf(item.suffixDisplayParts), active,
    docs: [textOf(item.documentation), textOf(item.parameters[active]?.documentation)].filter(Boolean).join('\n'),
  };
}

function outline(path: string): OutlineEntry[] {
  const coffee = coffees.get(path);
  if (coffee !== undefined) {
    // The compiled class has its methods, but its fields are lines after it.
    return coffee.source.split('\n').flatMap((text, line): OutlineEntry[] => {
      const [, indent = '', kind, name] = /^(\s*)(?:(?:export default |export )?(class) )?(@?[A-Za-z_$][\w$]*)/.exec(text) ?? [];
      if (name === undefined) return [];
      const from = offsetAt(coffee.source, line, 0);
      if (kind === 'class') return [{ name, kind: 'class', depth: 0, line: line + 1, from }];
      if (indent.length !== 2 && indent !== '\t') return [];
      const isMethod = new RegExp(`^\\s*${name.replace('$', '\\$')}\\s*:\\s*(\\(.*\\)\\s*)?[-=]>`).test(text);
      return isMethod || /^\s*@?[\w$]+\s*:/.test(text) ? [{ name, kind: isMethod ? 'method' : 'property', depth: 1, line: line + 1, from }] : [];
    });
  }
  const name = nameOf(path);
  const text = files.get(name)?.text;
  if (text === undefined) return [];
  const entries: OutlineEntry[] = [];
  const visit = (node: ts.NavigationTree, depth: number): void => {
    for (const each of node.childItems ?? []) {
      const span = each.nameSpan ?? each.spans[0];
      if (span === undefined || each.kind === 'alias') continue;
      entries.push({ name: each.text, kind: each.kind, depth, line: placeAt(text, span.start).line + 1, from: span.start });
      if (depth < 1 && ['class', 'interface', 'enum'].includes(each.kind)) visit(each, depth + 1);
    }
  };
  visit(serviceFor(path).getNavigationTree(name), 0);
  return entries;
}

const style: ts.FormatCodeSettings = { ...ts.getDefaultFormatCodeSettings('\n'), indentSize: 2, tabSize: 2, convertTabsToSpaces: true, semicolons: ts.SemicolonPreference.Ignore, trimTrailingWhitespace: true };

function format(path: string): TextEdit[] {
  if (isCoffee(path)) return [];
  return serviceFor(path).getFormattingEditsForDocument(nameOf(path), style).map(({ span, newText }) => ({ from: span.start, to: span.start + span.length, text: newText }));
}

function fixes(path: string, from: number, to: number, code: number): Fix[] {
  if (isCoffee(path)) return [];
  const name = nameOf(path);
  return serviceFor(path).getCodeFixesAtPosition(name, from, to, [code], style, preferences).slice(0, 6)
    .filter(({ changes }) => changes.every(({ fileName }) => fileName === name))
    .map(({ description, changes }) => ({ title: description, edits: changes.flatMap(({ textChanges }) => textChanges.map(({ span, newText }) => ({ from: span.start, to: span.start + span.length, text: newText }))) }));
}

function update(changed: Readonly<Record<string, string | null>>): void {
  for (const [path, text] of Object.entries(changed)) {
    if (text === null) {
      files.delete(nameOf(path));
      coffees.delete(path);
      version += 1;
    } else if (isCoffee(path)) setCoffee(path, text);
    else put(nameOf(path), text);
  }
}

const answers: { readonly [K in keyof Asked]: (...input: Asked[K]['input']) => Asked[K]['output'] } = {
  start: (types) => {
    for (const [name, text] of Object.entries(types)) put(`/${name}`, text);
    return null;
  },
  update: (changed) => { update(changed); return null; },
  /** Another project. */
  clear: () => { for (const name of [...files.keys()]) if (name.startsWith(ROOT)) files.delete(name); coffees.clear(); version += 1; return null; },
  check, complete, details, hover, definition, references, signature, outline, format, fixes,
  typeFile: (name) => files.get(`/${name}`)?.text ?? null,
};

onmessage = ({ data: { id, what, input } }: MessageEvent<{ id: number; what: keyof Asked; input: never }>) => {
  let answer: Answer;
  try {
    answer = { id, value: (answers[what] as (...input: unknown[]) => unknown)(...(input as unknown[])) };
  } catch (error) {
    answer = { id, error: error instanceof Error ? (error.stack ?? error.message) : String(error) };
  }
  postMessage(answer);
};
