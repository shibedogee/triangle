/** Dart as it publishes itself for web pages: the compiler for development and the language server, both in a worker. */
import type { Compiled } from '@triangle/scripts';
import { FOLDER } from './embedder.ts';
import { tidy } from './messages.ts';

interface Message { readonly id?: number; readonly method?: string; readonly params?: Record<string, unknown>; readonly result?: unknown; readonly error?: { readonly code: number; readonly message: string } }
interface Envelope { readonly payload: string; readonly port?: MessagePort }
type Listener = (params: Record<string, unknown>) => unknown;

/** Talks over a port as `doc/worker-protocol.md` of Dart's package `dartpad` describes it. */
class Line {
  readonly #port: MessagePort;
  readonly #listeners: Readonly<Record<string, Listener>>;
  readonly #waiting = new Map<number, { readonly resolve: (value: never) => void; readonly reject: (error: Error) => void }>();
  #count = 0;

  constructor(port: MessagePort, listeners: Readonly<Record<string, Listener>>) {
    this.#port = port;
    this.#listeners = listeners;
    port.onmessage = ({ data }: MessageEvent<Envelope | null>) => { if (data !== null) this.#take(JSON.parse(data.payload) as Message); };
  }

  #send(message: object, port?: MessagePort): void {
    this.#port.postMessage({ payload: JSON.stringify({ jsonrpc: '2.0', ...message }), ...(port !== undefined && { port }) }, port === undefined ? [] : [port]);
  }

  #take({ id, method, params = {}, result, error }: Message): void {
    if (method !== undefined) {
      const answer = this.#listeners[method]?.(params);
      if (id !== undefined) this.#send({ id, result: answer ?? {} });
      return;
    }
    const ask = this.#waiting.get(id!);
    this.#waiting.delete(id!);
    if (error === undefined) ask?.resolve(result as never);
    else ask?.reject(Object.assign(new Error(error.message), { code: error.code }));
  }

  ask<T = unknown>(method: string, params: object = {}, port?: MessagePort): Promise<T> {
    return new Promise((resolve, reject) => {
      this.#count += 1;
      this.#waiting.set(this.#count, { resolve, reject });
      this.#send({ id: this.#count, method, params }, port);
    });
  }

  fail(error: Error): void {
    for (const { reject } of this.#waiting.values()) reject(error);
    this.#waiting.clear();
  }
}

/** A message of the language server protocol. */
export type ServerMessage = Readonly<Record<string, unknown>>;

/** A folder of its own for the compiler or the language server. */
export class Workspace {
  readonly #line: Line;
  readonly #id: number;
  readonly #files = new Map<string, string>();
  readonly folder: string;

  constructor(line: Line, id: number, folder: string) {
    this.#line = line;
    this.#id = id;
    this.folder = folder;
  }

  ask<T = unknown>(method: string, params: object = {}, port?: MessagePort): Promise<T> { return this.#line.ask<T>(`workspace/${method}`, { workspaceId: this.#id, ...params }, port); }

  /** Makes the folder hold exactly these files. Returns the paths of those that have changed. */
  async show(files: ReadonlyMap<string, string>): Promise<readonly string[]> {
    const changed = [...files].filter(([path, text]) => this.#files.get(path) !== text);
    const gone = [...this.#files.keys()].filter((path) => !files.has(path));
    for (const [path, text] of changed) this.#files.set(path, text);
    for (const path of gone) this.#files.delete(path);
    await Promise.all([...changed.map(([path, text]) => this.ask('writeFileFromText', { path, text })), ...gone.map((path) => this.ask('deleteFileSystemEntity', { path }))]);
    return [...changed.map(([path]) => path), ...gone];
  }
}

export interface Dartpad {
  readonly openFolder: () => Promise<Workspace>;
  /** Gets what language servers say. */
  onServer(listener: (id: number, message: ServerMessage) => void): void;
  /** Resolves when the worker has stopped by a mistake. */
  readonly ended: Promise<Error>;
}

/** Starts it from the folder with its files. */
export async function startDartpad(address: string): Promise<Dartpad> {
  const worker = new Worker(new URL('./dartpad-worker.ts', import.meta.url), { type: 'module', name: 'dart' });
  const { port1, port2 } = new MessageChannel();
  const listeners = new Set<(id: number, message: ServerMessage) => void>();
  const line = new Line(port1, { 'workspace/languageServer/message': ({ languageServerId, message }) => { for (const each of listeners) each(languageServerId as number, message as ServerMessage); } });
  let timer = 0;
  const ended = new Promise<Error>((resolve) => {
    const end = (error: Error): void => {
      clearInterval(timer);
      worker.terminate();
      line.fail(error);
      resolve(error);
    };
    worker.onerror = (event) => end(new Error(event.message || 'Dart couldn’t start'));
    worker.onmessage = ({ data }: MessageEvent<{ error: string }>) => end(new Error(data.error));
  });
  worker.postMessage({ address, port: port2 }, [port2]);
  await line.ask('version');
  // It forgets everything if it isn't asked for 5 minutes.
  timer = window.setInterval(() => void line.ask('ping').catch(() => {}), 60_000);
  return {
    ended,
    onServer: (listener) => void listeners.add(listener),
    openFolder: async () => {
      const { workspaceId, workspaceFolder } = await line.ask<{ workspaceId: number; workspaceFolder: string }>('createWorkspace');
      return new Workspace(line, workspaceId, workspaceFolder);
    },
  };
}

const LANGUAGE = '3.12';

/** What a folder needs besides the scripts to use Incline. */
export function packageFiles(incline: Readonly<Record<string, string>>): Map<string, string> {
  const files = new Map(Object.entries(incline).map(([path, text]) => [`incline/lib/${path}`, text]));
  files.set('.dart_tool/package_config.json', JSON.stringify({ configVersion: 2, packages: [
    { name: 'incline', rootUri: '../incline/', packageUri: 'lib/', languageVersion: LANGUAGE }, { name: 'triangle', rootUri: `../${FOLDER}/`, packageUri: './', languageVersion: LANGUAGE },
  ] }));
  return files;
}

interface Pieces { readonly modules: ReadonlyMap<string, string>; readonly main: string }
interface Module { readonly moduleName: string; readonly code: string }

/** The compiler for playing in the editor. It only compiles what has changed. */
export class PlayCompiler {
  readonly #folder: Workspace;
  readonly #sandboxId: number;
  /** Everything that was compiled, by its name. */
  readonly #modules: Map<string, string>;
  #isRunning = false;
  /** The compiler can only do one thing after the other. */
  #turn: Promise<unknown> = Promise.resolve();

  private constructor(folder: Workspace, sandboxId: number, modules: Map<string, string>) {
    this.#folder = folder;
    this.#sandboxId = sandboxId;
    this.#modules = modules;
  }

  static async start(folder: Workspace): Promise<PlayCompiler> {
    // It thinks that it talks to a page that runs the program. That only keeps the code.
    const { port1, port2 } = new MessageChannel();
    const modules = new Map<string, string>();
    const keep = ({ modules: each }: Record<string, unknown>): void => { for (const { moduleName, code } of each as readonly Module[]) modules.set(moduleName, code); };
    let generation = 0;
    const kept = (params: Record<string, unknown>): object => { keep(params); generation += 1; return { generation }; };
    new Line(port1, { loadModules: keep, run: () => ({ status: 'running' }), hotRestart: kept, hotReload: kept });
    const { sandboxId } = await folder.ask<{ sandboxId: number }>('connectSandbox', {}, port2);
    return new PlayCompiler(folder, sandboxId, modules);
  }

  /** Returns the pieces of the program by their names, in JavaScript. */
  compile(files: ReadonlyMap<string, string>, incline: Readonly<Record<string, string>>, main: string): Promise<Pieces | Extract<Compiled, { problems: unknown }>> {
    const compiled = this.#turn.then(() => this.#compile(files, incline, main));
    this.#turn = compiled.catch(() => {});
    return compiled;
  }

  async #compile(files: ReadonlyMap<string, string>, incline: Readonly<Record<string, string>>, main: string): Promise<Pieces | Extract<Compiled, { problems: unknown }>> {
    await this.#folder.show(new Map([...packageFiles(incline), ...[...files].map(([path, text]) => [`${FOLDER}/${path}`, text] as const)]));
    try {
      if (this.#isRunning) await this.#folder.ask('sandbox/hotRestart', { sandboxId: this.#sandboxId });
      else await this.#folder.ask('sandbox/run', { sandboxId: this.#sandboxId, path: `${FOLDER}/${main}`, mode: 'console' });
      this.#isRunning = true;
    } catch (error) {
      if ((error as { code?: number }).code !== 7101) throw error;
      return { problems: problemsIn((error as Error).message, files) };
    }
    return { modules: new Map(this.#modules), main: `package:${FOLDER}/${main}` };
  }
}

/** The compiler says `file:///workspace/pad_1/triangle/scripts/orbit.dart:27:9: Error: Undefined name …`, and then shows the line. */
export function problemsIn(log: string, files: ReadonlyMap<string, string>): { path: string; at: number; message: string }[] {
  const found = log.split(/^(?=\S+:\/*\S*?:\d+:\d+: |\S+: (?:Error|Warning): )/m).flatMap((each) => {
    const [, uri, line, column, kind, text] = /^(\S+?)(?::(\d+):(\d+))?: (\w+): ([\s\S]*)/.exec(each) ?? [];
    if (kind !== 'Error') return [];
    // The line of the script, with a mark below the place.
    const message = tidy(text!.replace(/\n.*\n\s*\^+\s*$/, ''));
    const path = decodeURI(uri!).replace(/^(?:package:|\w+:\/\/(?:.*?\/)??)triangle\//, '');
    const source = files.get(path);
    if (source === undefined || line === undefined) return [{ path: '', at: 0, message: `${message} (${uri})` }];
    const start = source.split('\n').slice(0, Number(line) - 1).reduce((at, { length }) => at + length + 1, 0);
    return [{ path, at: start + Number(column) - 1, message }];
  });
  return found.length > 0 ? found : [{ path: '', at: 0, message: `Dart's compiler has failed:\n${log.trim()}` }];
}
