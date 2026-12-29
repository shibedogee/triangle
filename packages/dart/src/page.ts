/** Dart for a web page. Everything that is large is only loaded when it is used. */
import type { Compiled } from '@triangle/scripts';

export { type Diagnostic, type Edit, isOutdated, LanguageServer, type PlaceRange, type Position } from './server.ts';
export { FOLDER, loadLibraries, type Piece, startProgram } from './embedder.ts';
export { type Dartpad, packageFiles, PlayCompiler, type ServerMessage, startDartpad, Workspace } from './dartpad.ts';
export { tidy } from './messages.ts';

/** Compiles for an exported game, in a worker that ends right after it, since it takes a lot of memory. */
export function compileForExport(address: string, files: ReadonlyMap<string, string>, incline: Readonly<Record<string, string>>, main: string): Promise<Compiled> {
  const worker = new Worker(new URL('./dart2js-worker.ts', import.meta.url), { type: 'module', name: 'dart2js' });
  return new Promise<Compiled>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<{ result: Compiled } | { error: string }>) => ('error' in data ? reject(new Error(data.error)) : resolve(data.result));
    worker.onerror = (event) => reject(new Error(event.message || 'Dart’s compiler couldn’t start'));
    worker.postMessage({ address, input: [files, incline, main] });
  }).finally(() => worker.terminate());
}
