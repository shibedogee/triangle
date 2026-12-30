/**
 * Answers the script editor about scripts in Dart, by asking Dart's own language server. That one sees what the build
 * makes of a script: Incline is imported in it, and scripts in other languages are there as files in Dart.
 */
import { FOLDER, type Diagnostic, type Edit, LanguageServer, packageFiles, type PlaceRange, type Position, tidy } from '@triangle/dart/page';
import { isScript, joinPath } from '@triangle/scripts';
import { type DartLibrary, dartLibrary, DartScripts, type ForeignScript, makeProgram, readDart, relativePath } from '@triangle/scripts/dart';
import type { OpenProject } from '../project/project.ts';
import { compiling, dartpad, inclineForDart } from './dart.ts';
import type { ApiName, Asked, Completion, Definition, Fix, Found, OutlineEntry, Problem, Range, TextEdit } from './protocol.ts';
import { distance, meant } from './spelling.ts';

/** The language worker, which knows the other languages. */
export type AskWorker = <K extends keyof Asked>(what: K, ...input: Asked[K]['input']) => Promise<Asked[K]['output']>;

/** A text with its lines, since the server counts in lines. */
class Lines {
  readonly text: string;
  readonly #starts = [0];
  constructor(text: string) {
    this.text = text;
    for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) this.#starts.push(at + 1);
  }
  offsetOf({ line, character }: Position): number { return Math.min((this.#starts[line] ?? this.text.length) + character, this.text.length); }
  positionOf(at: number): Position {
    let [low, high] = [0, this.#starts.length];
    while (high - low > 1) { const middle = (low + high) >> 1; if (this.#starts[middle]! <= at) low = middle; else high = middle; }
    return { line: low, character: at - this.#starts[low]! };
  }
  lineAt(line: number): string { return this.text.slice(this.#starts[line], (this.#starts[line + 1] ?? this.text.length + 1) - 1); }
}

/** The other languages have their classes in files with this ending, since the server looks after no others. */
const VIEW = '.dart';

/** A script as the server sees it: with one more import, and with other names for some of its files. */
class Shown {
  readonly source: Lines;
  readonly shown: Lines;
  readonly #head: number;
  readonly #added: readonly { readonly at: number; readonly text: string }[];
  constructor(source: string, head: number, start: string, others: readonly { readonly at: number; readonly text: string }[]) {
    this.source = new Lines(source);
    this.#head = head;
    this.#added = [...(start === '' ? [] : [{ at: head, text: start }]), ...others];
    let [text, last] = ['', 0];
    for (const each of this.#added) { text += source.slice(last, each.at) + each.text; last = each.at; }
    this.shown = new Lines(text + source.slice(last));
  }
  toServer(at: number): Position { return this.shown.positionOf(this.#added.reduce((sum, each) => (each.at <= at ? sum + each.text.length : sum), at)); }
  toScript(place: Position): number {
    let at = this.shown.offsetOf(place);
    for (const each of this.#added) { if (at <= each.at) break; at = Math.max(each.at, at - each.text.length); }
    return at;
  }
  /** Whether a place is in the import that was added. */
  isAdded({ start, end }: PlaceRange): boolean { const size = this.#added[0]?.at === this.#head ? this.#added[0].text.length : 0; return size > 0 && this.shown.offsetOf(start) >= this.#head && this.shown.offsetOf(end) < this.#head + size; }
  range({ start, end }: PlaceRange): Range { return { from: this.toScript(start), to: this.toScript(end) }; }
  edit({ range, newText }: Edit): TextEdit {
    const place = this.range(range);
    const text = newText.replaceAll(/(?<=['"][^'"\n]*\.(?:ts|js|mjs|coffee))\.dart(?=['"])/g, '');
    // The first import comes behind the one that was added.
    if (place.from !== this.#head || place.to !== this.#head || !/^\s*import\s/.test(text)) return { ...place, text };
    return { ...place, text: `${text.trim()}\n${/^(?:import|export|part)\s/.test(this.source.text.slice(this.#head)) ? '' : '\n'}` };
  }
}

interface Item { readonly label: string; readonly kind?: number; readonly sortText?: string; readonly insertText?: string; readonly filterText?: string; readonly detail?: string; readonly documentation?: { readonly value: string } | string; readonly labelDetails?: { readonly detail?: string }; readonly textEdit?: { readonly newText: string }; readonly additionalTextEdits?: readonly Edit[]; readonly data?: { readonly importUris?: readonly string[] } }
interface Place { readonly uri: string; readonly range: PlaceRange }
interface DocumentSymbol { readonly name: string; readonly kind: number; readonly detail?: string; readonly selectionRange: PlaceRange; readonly children?: readonly DocumentSymbol[] }
interface Action { readonly title: string; readonly kind?: string; readonly diagnostics?: readonly Diagnostic[]; readonly edit?: { readonly documentChanges?: readonly { readonly textDocument: { readonly uri: string }; readonly edits: readonly Edit[] }[] } }

const KINDS: Readonly<Record<number, string>> = { 2: 'method', 3: 'function', 4: 'class', 5: 'property', 6: 'let', 7: 'class', 8: 'interface', 9: 'module', 10: 'property', 13: 'enum', 14: 'keyword', 20: 'enum member', 21: 'const', 25: 'type' };
/** Those of an outline have other numbers. */
const SYMBOLS: Readonly<Record<number, string>> = { 5: 'class', 6: 'method', 7: 'property', 8: 'property', 9: 'constructor', 10: 'enum', 11: 'interface', 12: 'function', 13: 'variable', 14: 'const', 22: 'enum member' };

/** Dart's own libraries that make sense in a game. The others are for pages, servers and tools. */
const LIBRARIES = ['async', 'collection', 'convert', 'math', 'typed_data', 'js_interop', 'js_interop_unsafe'];
const isUsable = (uri: string): boolean => (uri.startsWith('dart:') ? LIBRARIES.includes(uri.slice(5)) : !uri.startsWith('package:') || uri.startsWith(`package:${FOLDER}/`));
/** Whether something only works on imports that scripts can have. */
const canImport = (text: string): boolean => [...text.matchAll(/['"]((?:dart|package):[^'"]*)['"]/g)].every(([, uri]) => uri!.startsWith('dart:') && isUsable(uri!));

/** The script in another language that a file of the server stands for, or else the file. */
const scriptOf = (path: string): string => path.replace(/(?<=\.(?:ts|js|mjs|coffee))\.dart$/, '');

const markdown = (docs: Item['documentation']): string => (typeof docs === 'string' ? docs : (docs?.value ?? '')).trim();
const INCLINE = 'incline/lib/';
const OPTIONS = 'linter:\n  rules:\n    - prefer_relative_imports\n';

/** What puts something right for sure, so it is offered beside the problem. */
const CLEAR = /^(?:Change to '|Import library '|Add '\?\?'|Add missing|Remove unused|Insert|Replace with)/;

export class DartAnswers {
  readonly #open: OpenProject;
  readonly #askWorker: AskWorker;
  readonly #sendNow: () => Promise<void>;
  #scripts = new Map<string, Shown>();
  #foreign: Readonly<Record<string, ForeignScript>> = {};
  /** By what `#foreign` was made. */
  #from = '';
  #views = new Map<string, Lines>();
  #problems: readonly { readonly path: string; readonly at: number; readonly message: string }[] = [];
  /** Whether a word belongs to Incline, by the words before it. */
  readonly #known = new Map<string, ApiName['kind'] | null>();

  constructor(open: OpenProject, askWorker: AskWorker, sendNow: () => Promise<void>) {
    this.#open = open;
    this.#askWorker = askWorker;
    this.#sendNow = sendNow;
  }

  /** Shows the scripts to the server as they are now. */
  async #sync(isThorough = false): Promise<{ readonly server: LanguageServer; readonly library: DartLibrary }> {
    const { files } = await inclineForDart();
    const library = dartLibrary(files['incline.dart']!);
    const server = await startServer();
    const paths = this.#open.paths.peek().filter(isScript);
    const sources = new Map(paths.filter((path) => path.endsWith('.dart')).map((path) => [path, this.#open.text(path) ?? '']));
    const others = paths.filter((path) => !path.endsWith('.dart'));
    // What others have changes rarely while something is written in Dart.
    const from = [...others.map((path) => this.#open.text(path)), ...others].join('\0');
    if (isThorough || from !== this.#from) {
      await this.#sendNow();
      this.#foreign = others.length === 0 ? {} : await this.#askWorker('describeForDart', others);
      this.#from = from;
    }
    const foreign = new Map(Object.entries(this.#foreign));
    const scripts = new DartScripts(sources, foreign, library);
    const shown = new Map<string, Shown>();
    for (const [path, text] of sources) {
      const it = scripts.get(path);
      const known = this.#scripts.get(path);
      const imports = (it?.imports ?? []).filter(({ uri }) => foreign.has(joinPath(path, uri) ?? '')).map(({ uri, at }) => ({ at: text.indexOf(uri, at) + uri.length, text: VIEW }));
      const next = new Shown(text, it?.head ?? 0, it === undefined ? '' : `${scripts.importFor(it)} `, imports);
      shown.set(path, known?.shown.text === next.shown.text ? known : next);
    }
    this.#scripts = shown;
    this.#views = new Map([...foreign].map(([path, { code }]) => [path, this.#views.get(path)?.text === code ? this.#views.get(path)! : new Lines(code)]));
    if (isThorough) this.#problems = makeProgram(sources, foreign, library, new Set()).problems;
    server.show(new Map([
      ...[...shown].map(([path, each]) => [`${FOLDER}/${path}`, each.shown.text] as const), ...[...this.#views].map(([path, { text }]) => [`${FOLDER}/${path}${VIEW}`, text] as const),
    ]));
    return { server, library };
  }

  async #at(path: string): Promise<{ readonly server: LanguageServer; readonly library: DartLibrary; readonly script: Shown; readonly file: string } | null> {
    const { server, library } = await this.#sync();
    const script = this.#scripts.get(path);
    return script === undefined ? null : { server, library, script, file: `${FOLDER}/${path}` };
  }

  async check(path: string): Promise<readonly Problem[]> {
    const { server } = await this.#sync(true);
    const script = this.#scripts.get(path);
    if (script === undefined) return [];
    const file = `${FOLDER}/${path}`;
    const marks = (await server.problemsOf(file)).filter((each) => !script.isAdded(each.range) && isAboutScript(script, each));
    const actions = await Promise.all(marks.slice(0, 12).map((each) => this.#actions(server, script, file, each.range, [each])));
    const found = marks.map((each, index): Problem => {
      const { code = 0, message, severity = 1 } = each;
      const isHint = severity > 2 || /^unused_|^dead_code/.test(String(code));
      const { [index]: fixes = [] } = actions;
      const clear = fixes.find(({ title, edits }) => CLEAR.test(title) && (!title.startsWith('Change to') || isNear(script.source.text.slice(edits[0]!.from, edits[0]!.to), edits[0]!.text)));
      return { ...script.range(each.range), message: tidy(message), code, severity: isHint ? 'info' : severity === 1 ? 'error' : 'warning', fixable: fixes.length > 0, ...(clear !== undefined && !isHint && { fix: clear.title }) };
    });
    const own = this.#problems.filter((each) => each.path === path).map(({ at, message }): Problem => ({ from: at, to: at + (/^[\w$]+/.exec(script.source.text.slice(at))?.[0].length ?? 1), message, code: 0, severity: 'error', fixable: false }));
    return [...own, ...found.filter(({ from, severity }) => !(severity === 'error' && own.some((each) => each.from === from)))];
  }

  async #actions(server: LanguageServer, script: Shown, file: string, range: PlaceRange, diagnostics: readonly Diagnostic[]): Promise<Fix[]> {
    const found = await server.about<readonly Action[] | null>('codeAction', file, { range, context: { diagnostics, only: ['quickfix'] } });
    const fixes = (found ?? []).flatMap(({ title, kind = '', edit, diagnostics: about = [] }): Fix[] => {
      // It answers for the whole line.
      if (diagnostics.length > 0 && !about.some((each) => diagnostics.some((other) => isSameRange(each.range, other.range) && each.code === other.code))) return [];
      const changes = edit?.documentChanges ?? [];
      const edits = changes.flatMap((each) => each.edits);
      // Marks can't be turned off here, and what is wrong in another file is put right there.
      if (!kind.startsWith('quickfix') || kind.includes('ignore') || edits.length === 0 || changes.some(({ textDocument: { uri } }) => server.pathOf(uri) !== file)) return [];
      if (!canImport(title) || !edits.every(({ newText }) => canImport(newText))) return [];
      return [{ title: title.replace(/\.dart'$/, (end) => (/\.(?:ts|js|mjs|coffee)\.dart'$/.test(title) ? "'" : end)), edits: edits.map((each) => script.edit(each)).sort((a, b) => a.from - b.from) }];
    });
    const isUnknown = diagnostics.some(({ code }) => /^undefined_|_non_class$|^not_a_type$|^non_type_/.test(String(code)));
    const meant = isUnknown ? await this.#nearest(server, script, file, range) : null;
    return [...(meant === null ? [] : [meant]), ...fixes.filter(({ title }) => !title.startsWith('Change to') || (meant === null && isUnknown) || !isUnknown)].slice(0, 8);
  }

  /** The name that was probably meant. The server itself only looks through what the script has made. */
  async #nearest(server: LanguageServer, script: Shown, file: string, range: PlaceRange): Promise<Fix | null> {
    const { from, to } = script.range(range);
    const word = script.source.text.slice(from, to);
    if (!/^[\w$]{3,}$/.test(word)) return null;
    // Everything that begins with the same letter.
    const names = (await this.#offers(server, file, script.toServer(from + 1))).filter(({ data }) => (data?.importUris ?? []).length === 0).map(({ label }) => label);
    const best = meant(word, names.filter((name) => name !== word));
    return best === null ? null : { title: `Change to '${best}'`, edits: [{ from, to, text: best }] };
  }

  /** The server drops a question for names when the next one comes, so they wait for each other. */
  #offers(server: LanguageServer, file: string, position: Position): Promise<readonly Item[]> {
    const offers = this.#turn.then(async () => (await server.about<{ readonly items: readonly Item[] }>('completion', file, { position, context: { triggerKind: 1 } })).items);
    this.#turn = offers.catch(() => {});
    return offers;
  }
  #turn: Promise<unknown> = Promise.resolve();

  async fixes(path: string, from: number, to: number, code: number | string): Promise<readonly Fix[]> {
    const it = await this.#at(path);
    if (it === null) return [];
    const { server, script, file } = it;
    const range = { start: script.toServer(from), end: script.toServer(to) };
    const about = (await server.problemsOf(file)).filter((each) => each.code === code && script.toScript(each.range.start) === from);
    return this.#actions(server, script, file, about[0]?.range ?? range, about);
  }

  async complete(path: string, at: number): Promise<Asked['complete']['output']> {
    const it = await this.#at(path);
    if (it === null) return { list: [], isMember: false };
    const { server, script, file, library } = it;
    const { text } = script.source;
    const before = text.slice(text.lastIndexOf('\n', at - 1) + 1, at);
    if (/^\s*(?:import|export|part)\s+(['"])[^'"]*$/.test(before)) {
      const own = relativeTo(path);
      const scripts = this.#open.paths.peek().filter((each) => isScript(each) && each !== path).map((each) => ({ name: own(each), kind: 'script', sort: '11' }));
      return { list: [...scripts, ...LIBRARIES.map((each) => ({ name: `dart:${each}`, kind: 'string', sort: '15' }))], isMember: false };
    }
    const call = callBefore(before, library);
    if (call !== null) {
      await this.#sendNow();
      const list = await this.#askWorker('texts', call);
      if (list.length > 0) return { list, isMember: false };
    }
    const items = await this.#offers(server, file, script.toServer(at));
    const list = new Map<string, Completion>();
    for (const item of [...items].sort((a, b) => ((a.sortText ?? '') < (b.sortText ?? '') ? -1 : 1))) {
      const uris = item.data?.importUris ?? [];
      const [from] = uris;
      if (!uris.every(isUsable) || item.label.includes('$') || /^[A-Z]\w*Api$/.test(item.label)) continue;
      const source = from === undefined ? undefined : from.startsWith('dart:') ? from : relativeTo(path)(scriptOf(from.slice(`package:${FOLDER}/`.length)));
      const insert = item.textEdit?.newText ?? item.insertText ?? item.label;
      const key = `${item.label} ${source}`;
      if (list.has(key)) continue;
      list.set(key, { name: item.label, kind: KINDS[item.kind ?? 0] ?? 'let', sort: source !== undefined ? '16' : (item.sortText ?? '') < '9480' ? '11' : '15', data: item, ...(insert !== item.label && { insert }), ...(source !== undefined && { source }) });
    }
    return { list: [...list.values()], isMember: /\.\s*[\w$]*$/.test(before) };
  }

  async details(path: string, _at: number, name: string, _source?: string, data?: unknown): Promise<Asked['details']['output']> {
    const { server } = await this.#sync();
    const script = this.#scripts.get(path);
    if (script === undefined || data === undefined) return null;
    const item = data as Item;
    const full = item.data === undefined ? item : await server.ask<Item>('completionItem/resolve', item);
    const detail = (item.detail ?? '').replace(/^Auto import from .*/, '');
    return { signature: /^\(/.test(detail) ? name + detail : detail === '' ? name : `${detail} ${name}`, docs: markdown(full.documentation), edits: (full.additionalTextEdits ?? []).map((each) => script.edit(each)) };
  }

  async hover(path: string, at: number): Promise<Asked['hover']['output']> {
    const it = await this.#at(path);
    const found = await it?.server.about<{ readonly contents: { readonly value: string }; readonly range: PlaceRange } | null>('hover', it.file, { position: it.script.toServer(at) });
    if (!it || !found) return null;
    const { contents: { value }, range } = found;
    const [about, ...docs] = value.split(/\n---\n/);
    const signature = /```dart\n([\s\S]*?)\n```/.exec(about!)?.[1];
    // Without that it only says that it doesn't know the type.
    return signature === undefined ? null : { ...it.script.range(range), signature, docs: docs.join('\n').trim() };
  }

  async signature(path: string, at: number): Promise<Asked['signature']['output']> {
    const it = await this.#at(path);
    const help = await it?.server.about<{ readonly activeParameter?: number; readonly signatures: readonly { readonly label: string; readonly documentation?: Item['documentation']; readonly parameters: readonly { readonly label: string }[] }[] } | null>('signatureHelp', it.file, { position: it.script.toServer(at) });
    const [first] = help?.signatures ?? [];
    if (first === undefined) return null;
    const { label, documentation } = first;
    const parameters = first.parameters.map((each) => each.label);
    const start = label.indexOf('(') + 1;
    return { before: label.slice(0, start), parameters, after: ')', active: help!.activeParameter ?? -1, docs: markdown(documentation) };
  }

  async outline(path: string): Promise<readonly OutlineEntry[]> {
    const it = await this.#at(path);
    if (it === null) return [];
    const found = await it.server.about<readonly DocumentSymbol[] | null>('documentSymbol', it.file);
    const list = (symbols: readonly DocumentSymbol[], depth: number): OutlineEntry[] => symbols.flatMap(({ name, kind, detail, selectionRange, children = [] }) => {
      const from = it.script.toScript(selectionRange.start);
      return [{ name, kind: SYMBOLS[kind] ?? 'let', depth, line: it.script.source.positionOf(from).line + 1, from, ...(detail?.startsWith('(') && { takes: [...detail.matchAll(/([$\w]+)(?: = [^,)]*)?[,)\]}]/g)].map(([, own]) => own!) }) }, ...(depth < 1 ? list(children, depth + 1) : [])];
    });
    return list(found ?? [], 0);
  }

  async format(path: string): Promise<readonly TextEdit[] | null> {
    const it = await this.#at(path);
    if (it === null) return null;
    const { source } = it.script;
    const edits = await it.server.format(source.text);
    // It says nothing of a script that is fine as it is, and nothing of one with mistakes.
    if (edits === null) return (await it.server.problemsOf(it.file)).some(({ severity }) => severity === 1) ? null : [];
    return edits.map(({ range, newText }) => ({ from: source.offsetOf(range.start), to: source.offsetOf(range.end), text: newText }));
  }

  /** A place of the server in a script or in Incline. Null for other files. */
  #found(server: LanguageServer, { uri, range }: Place, incline: Readonly<Record<string, string>>): Found | null {
    const file = server.pathOf(uri);
    if (file?.startsWith(INCLINE)) {
      const name = file.slice(INCLINE.length);
      const lines = new Lines(incline[name] ?? '');
      return { path: `incline/${name}`, from: lines.offsetOf(range.start), to: lines.offsetOf(range.end), line: range.start.line + 1, text: '' };
    }
    const path = file?.slice(FOLDER.length + 1) ?? '';
    const script = this.#scripts.get(path);
    if (script === undefined || script.isAdded(range)) return null;
    const place = script.range(range);
    const { line } = script.source.positionOf(place.from);
    return { path, ...place, line: line + 1, text: script.source.lineAt(line).trim() };
  }

  async definition(path: string, at: number): Promise<readonly Definition[]> {
    const it = await this.#at(path);
    if (it === null) return [];
    const { files } = await inclineForDart();
    const places = (await it.server.about<readonly Place[] | null>('definition', it.file, { position: it.script.toServer(at) })) ?? [];
    return (await Promise.all(places.map(async (place) => this.#found(it.server, place, files) ?? await this.#inOther(it.server, place)))).filter((each) => each !== null);
  }

  /** Where a script in another language has what the server found in the Dart that was made for it. */
  async #inOther(server: LanguageServer, { uri, range }: Place): Promise<Found | null> {
    const path = scriptOf(server.pathOf(uri)?.slice(FOLDER.length + 1) ?? '');
    const view = this.#views.get(path);
    if (view === undefined) return null;
    const name = view.text.slice(view.offsetOf(range.start), view.offsetOf(range.end));
    const owner = ownerIn(view.text, view.offsetOf(range.start));
    const entry = entryOf(await this.#askWorker('outline', path), owner === name ? null : owner, name);
    if (entry === undefined) return null;
    const lines = new Lines(this.#open.text(path) ?? '');
    return { path, from: entry.from, to: entry.from + name.length, line: entry.line, text: lines.lineAt(entry.line - 1).trim() };
  }

  async references(path: string, at: number): Promise<readonly Found[]> {
    const it = await this.#at(path);
    if (it === null) return [];
    const own = await this.#uses(it.server, it.file, it.script.toServer(at));
    // What is made in this file or in another language can be used there too.
    const [made] = (await this.definition(path, at)).filter((each) => !each.path.startsWith('incline/'));
    if (made === undefined) return own;
    await this.#sendNow();
    return join(own, await this.#askWorker('references', made.path, made.from));
  }

  async #uses(server: LanguageServer, file: string, position: Position): Promise<Found[]> {
    const places = (await server.about<readonly Place[] | null>('references', file, { position, context: { includeDeclaration: true } })) ?? [];
    return places.map((place) => this.#found(server, place, {})).filter((each) => each !== null && !each.path.startsWith('incline/')) as Found[];
  }

  /** The uses in Dart of something that a script in another language has, or that others found in a script in Dart. */
  async usesOf({ path, from, to }: Found): Promise<readonly Found[]> {
    const { server } = await this.#sync();
    const script = this.#scripts.get(path);
    if (script !== undefined) return this.#uses(server, `${FOLDER}/${path}`, script.toServer(from));
    const view = this.#views.get(path);
    if (view === undefined) return [];
    const name = (this.#open.text(path) ?? '').slice(from, to).replace(/^@/, '');
    const outline = await this.#askWorker('outline', path);
    const index = outline.findIndex((each) => each.name === name && Math.abs(each.from - from) <= 1);
    if (index < 0) return [];
    const owner = outline.slice(0, index).findLast(({ depth }) => depth < outline[index]!.depth)?.name ?? null;
    const at = placeIn(view.text, owner, name);
    return at === null ? [] : this.#uses(server, `${FOLDER}/${path}${VIEW}`, view.positionOf(at));
  }

  async api(path: string): Promise<Asked['api']['output']> {
    const it = await this.#at(path);
    if (it === null) return { names: [], unread: [] };
    const { server, script, file, library } = it;
    const { files } = await inclineForDart();
    const { data } = (await server.about<{ readonly data: readonly number[] } | null>('semanticTokens/full', file)) ?? { data: [] };
    const words = wordsOf(files['incline.dart']!);
    const { text } = script.source;
    const names: Promise<ApiName | null>[] = [];
    let [line, character] = [0, 0];
    for (let index = 0; index < data.length; index += 5) {
      const [down, right, length, type] = data.slice(index, index + 4) as [number, number, number, number];
      [line, character] = [line + down, down > 0 ? right : character + right];
      const range = { start: { line, character }, end: { line, character: character + length } };
      const { from, to } = script.range(range);
      const word = text.slice(from, to).replace(/^@/, '');
      if (script.isAdded(range) || !words.has(word) || !/^(?:annotation|class|enum|enumMember|type|method|function|property|variable|source)$/.test(server.tokenTypes[type] ?? '')) continue;
      const place = to - word.length;
      const isMade = /^\s*(?:@override\s+)?[\w<>?, ]*$/.test(text.slice(text.lastIndexOf('\n', place - 1) + 1, place)) && /^\s*(?:\(|=>|=[^=])/.test(text.slice(to));
      // The same words mean the same in all of a script, nearly always.
      const key = `${path}\0${/[\w$.?!()]*$/.exec(text.slice(0, place))![0]}${word}${isMade ? '\0' : ''}`;
      names.push((async () => {
        if (!this.#known.has(key)) {
          const [found] = (await server.about<readonly Place[] | null>('definition', file, { position: range.start })) ?? [];
          const isIncline = found !== undefined && (server.pathOf(found.uri)?.startsWith(INCLINE) || (isMade && library.nodes.get('Node2D')?.has(word) === true));
          this.#known.set(key, !isIncline ? null : text[place - 1] === '@' || /^(?:method|function)$/.test(server.tokenTypes[type]!) ? 'function' : /^[A-Z]/.test(word) ? 'class' : 'property');
        }
        const kind = this.#known.get(key)!;
        return kind === null ? null : { from: place, to, kind };
      })());
    }
    return { names: (await Promise.all(names)).filter((each) => each !== null), unread: [] };
  }
}

/** Unlike what is about the import that was added, or about Incline being imported again. */
function isAboutScript({ shown }: Shown, { code, range, message }: Diagnostic): boolean {
  if (code === 'todo' || code === 'prefer_relative_imports') return false;
  const text = shown.text.slice(shown.offsetOf(range.start), shown.offsetOf(range.end));
  return !(/import/.test(String(code)) && /package:incline\/incline\.dart/.test(text + message));
}

/** Whether a name may be the other one with a slip. The server also offers names that have little in common. */
const isNear = (a: string, b: string): boolean => distance(a.toLowerCase(), b.toLowerCase()) <= Math.max(1, Math.floor(Math.max(a.length, b.length) * 0.34));

const isSameRange = (a: PlaceRange, b: PlaceRange): boolean => a.start.line === b.start.line && a.start.character === b.start.character && a.end.line === b.end.line && a.end.character === b.end.character;
const relativeTo = (path: string) => (other: string): string => relativePath(path, other);
const isSame = (a: Found, b: Found): boolean => a.path === b.path && a.from === b.from;
export const join = (a: readonly Found[], b: readonly Found[]): readonly Found[] => [...a, ...b.filter((each) => !a.some((other) => isSame(each, other)))];

let inclineWords: { readonly of: string; readonly words: ReadonlySet<string> } | null = null;
function wordsOf(incline: string): ReadonlySet<string> {
  if (inclineWords?.of !== incline) inclineWords = { of: incline, words: new Set(incline.match(/[A-Za-z_$][\w$]*/g)) };
  return inclineWords.words;
}

/** The class around a place in the Dart that was made for a script. */
function ownerIn(view: string, at: number): string | null {
  const script = readDart(view);
  return script.classes.findLast((each) => each.at <= at && [...each.fields, ...each.methods].some((other) => Math.abs(other.at - at) < 1))?.name ?? null;
}

function entryOf(outline: readonly OutlineEntry[], owner: string | null, name: string): OutlineEntry | undefined {
  const start = owner === null ? 0 : outline.findIndex((each) => each.name === owner) + 1;
  return outline.slice(start).find((each) => each.name === name && (owner === null) === (each.depth === 0));
}

function placeIn(view: string, owner: string | null, name: string): number | null {
  const script = readDart(view);
  if (owner !== null) return script.classes.filter((each) => each.name === owner).flatMap(({ fields, methods }) => [...fields, ...methods]).find((each) => each.name === name)?.at ?? null;
  const known = script.classes.find((each) => each.name === name)?.at;
  const at = known ?? view.search(new RegExp(`(?<![\\w$.])${name.replaceAll('$', '\\$')}(?=\\s*(?:\\(|=>|=|;))`));
  return at < 0 ? null : at;
}

/**
 * A call of Incline in which a text is being written, as TypeScript has it: `this.find("` for `find('`, and
 * `Audio.play('a.ogg', { bus: "` for `Audio.play('a.ogg', bus: '`.
 */
function callBefore(before: string, library: DartLibrary): { readonly code: string; readonly at: number } | null {
  const [, chain, first = '', setting, given = ''] = /((?:[\w$]+[?!]?\.)*[\w$]+)(?:<[\w$<>, ]*>)?\(\s*((?:'[^']*'\s*,\s*)*)(?:\w+:\s*(?:'[^']*'|[^,()'"]+)\s*,\s*)*(?:(\w+):\s*)?['"]([^'"]*)$/.exec(before) ?? [];
  if (chain === undefined) return null;
  const words = chain.replaceAll(/[?!]/g, '');
  const [name] = words.split('.') as [string];
  // Whatever a sound is kept in, only sounds go to a text.
  const start = words.endsWith('.goTo') ? 'Audio.play("").goTo' : library.nodes.get('Node2D')?.has(name) ? `this.${words}` : /^[A-Z]/.test(name) && library.names.has(name) ? words : null;
  if (start === null) return null;
  const code = `export default class extends Node2D { onReady() { ${start}(${setting === undefined ? '' : `${first}{ ${setting}: `}"`;
  return { code: `${code}${given}"${setting === undefined ? '' : ' }'}); } }\n`, at: code.length + given.length };
}

/** What the server looks at first, so that it has read Incline and Dart's own libraries when a script comes. */
const FIRST = new Map([[`${FOLDER}/first.dart`, "import 'package:incline/incline.dart';\n\nclass First extends Node2D {\n  @override\n  void onUpdate(double dt) {\n    rotation += dt;\n  }\n}\n"]]);

/** One for all projects, since it takes a while to start. */
let running: { readonly on: object; readonly server: Promise<LanguageServer> } | null = null;
export async function startServer(): Promise<LanguageServer> {
  const pad = await dartpad();
  if (running?.on !== pad) {
    const server = (async () => {
      const { files } = await inclineForDart();
      await compiling;
      const server = await LanguageServer.start(pad, await pad.openFolder(), new Map([...packageFiles(files), [`${FOLDER}/analysis_options.yaml`, OPTIONS]]));
      server.show(FIRST);
      await server.problemsOf([...FIRST.keys()][0]!);
      return server;
    })();
    server.catch(() => { running = null; });
    running = { on: pad, server };
  }
  return running.server;
}
