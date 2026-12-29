/** Tells scripts in Dart about those in other languages, with what the script editor knows. Only for Node. */
import type { ForeignScript } from '@triangle/scripts/dart';
import { joinPath, SCRIPT_ENDINGS } from '@triangle/scripts';
import { answers } from '../../editor/src/scripts/answers.ts';
import { typeFiles } from '../../editor/static-files.ts';

let isStarted = false;
const IMPORTS = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*(["'])([^"'\n:]*)\1/g;

export async function describeScripts(paths: readonly string[], read: (path: string) => Promise<string | null>, incline: string): Promise<ReadonlyMap<string, ForeignScript>> {
  if (!isStarted) {
    answers.start(typeFiles());
    answers.startDart(incline);
    isStarted = true;
  }
  answers.clear();
  const files: Record<string, string> = {};
  const queue = [...paths];
  for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
    const text = files[path] === undefined ? await read(path) : null;
    if (text === null) continue;
    files[path] = text;
    for (const [, , address] of text.matchAll(IMPORTS)) {
      const other = joinPath(path, address!);
      if (other !== null) queue.push(...['', ...SCRIPT_ENDINGS].map((ending) => other + ending));
    }
  }
  answers.update(files);
  return new Map(Object.entries(answers.describeForDart(paths)));
}
