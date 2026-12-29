/** Dart's compiler for exported games, dart2js, which `build` makes for browsers out of Dart's source. */

import { tidy } from './messages.ts';

/** What the compiler reads of Dart itself, and the compiler. */
export interface Dart2js {
  /** `dart2js.mjs`, which starts the WebAssembly. */
  readonly module: { compile(bytes: BufferSource): Promise<{ instantiate(imports: object): Promise<{ invokeMain(): void }> }> };
  readonly wasm: BufferSource;
  /** `dart2js_platform.dill`: Dart's own libraries. */
  readonly platform: Uint8Array;
}

type Run = (files: { get(path: string): Uint8Array | undefined }, main: string, flags: readonly string[]) => Promise<{ ok: boolean; log: string; outputs: ReadonlyMap<string, string> }>;

export interface Problem { readonly path: string; readonly at: number; readonly message: string }
export type Result = { readonly code: string } | { readonly problems: readonly Problem[] };

const ROOT = '/game/';
const INCLINE = '/incline/lib/';
const CONFIG = JSON.stringify({ configVersion: 2, packages: [{ name: 'incline', rootUri: 'file:///incline/', packageUri: 'lib/', languageVersion: '3.12' }, { name: 'game', rootUri: `file://${ROOT}`, packageUri: './', languageVersion: '3.12' }] });

/** Starts the compiler. The function that it returns compiles `main` with `files`, and Incline's own files from `incline`. */
export async function startDart2js({ module, wasm, platform }: Dart2js): Promise<(files: ReadonlyMap<string, string>, incline: Readonly<Record<string, string>>, main: string) => Promise<Result>> {
  const shared = globalThis as unknown as { location?: unknown; dart2jsReady?: () => void; dart2js?: Run };
  // Dart asks where it runs. Node doesn't say it.
  shared.location ??= { href: 'file:///' };
  const ready = new Promise<void>((resolve) => { shared.dart2jsReady = resolve; });
  (await (await module.compile(wasm)).instantiate({})).invokeMain();
  await ready;
  const run = shared.dart2js!;
  delete shared.dart2jsReady;
  delete shared.dart2js;

  return async (files, incline, main) => {
    const all = new Map<string, Uint8Array>([['/platform/dart2js_platform.dill', platform], ['/package_config.json', new TextEncoder().encode(CONFIG)]]);
    for (const [path, text] of files) all.set(ROOT + path, new TextEncoder().encode(text));
    for (const [path, text] of Object.entries(incline)) all.set(INCLINE + path, new TextEncoder().encode(text));
    const { ok, log, outputs } = await run({ get: (path) => all.get(decodeURI(path)) }, ROOT + main, []);
    const code = outputs.get('.js') ?? [...outputs].find(([name]) => name.endsWith('.js'))?.[1];
    if (ok && code !== undefined) return { code: code.replace(/\n\/\/# sourceMappingURL=.*\s*$/, '\n') };
    return { problems: problemsIn(log, files) };
  };
}

/** The compiler says `error file:///game/scripts/orbit.dart 120 125: Undefined name …`. */
function problemsIn(log: string, files: ReadonlyMap<string, string>): Problem[] {
  const found: Problem[] = [];
  for (const each of log.split(/^(?=(?:error|warning|hint|info|context|crash) \S+ (?:\d+|null) (?:\d+|null): )/m)) {
    const [, kind, uri, at, message] = /^(\w+) (\S+) (\d+|null) (?:\d+|null): ([\s\S]*)/.exec(each) ?? [];
    if (kind !== 'error' && kind !== 'crash') continue;
    const path = decodeURI(uri!).replace(`file://${ROOT}`, '');
    found.push(files.has(path) && at !== 'null' ? { path, at: Number(at), message: tidy(message!) } : { path: '', at: 0, message: `${tidy(message!)} (${uri})` });
  }
  return found.length > 0 ? found : [{ path: '', at: 0, message: `Dart's compiler has failed:\n${log.trim()}` }];
}
