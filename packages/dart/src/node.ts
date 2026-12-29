/** Dart for Node: for exports from the command line, and for tests. */
import { readFile } from 'node:fs/promises';
import type { DartTools } from '@triangle/scripts';
import { type Dart2js, startDart2js } from './dart2js.ts';
import { inclineFiles } from './files.ts';

const read = (path: string): Promise<Buffer<ArrayBuffer>> => readFile(new URL(path, import.meta.url)) as Promise<Buffer<ArrayBuffer>>;

let tools: Promise<DartTools> | null = null;

export function dartTools(): Promise<DartTools> {
  tools ??= start();
  return tools;
}

async function start(): Promise<DartTools> {
  const [wasm, platform, { files, license }, module] = await Promise.all([
    read('../dart2js/dart2js.wasm'), read('../dart2js/dart2js_platform.dill'), inclineFiles(),
    import(new URL('../dart2js/dart2js.mjs', import.meta.url).href) as Promise<Dart2js['module']>,
  ]);
  const compile = await startDart2js({ module, wasm, platform: new Uint8Array(platform) });
  return {
    license, incline: files['incline.dart']!,
    compile: (sources, main) => compile(sources, files, main),
    describe: async (paths, readScript) => {
      // The script editor knows the types of scripts. It is large, so it is only loaded if a script in Dart imports another one.
      const { describeScripts } = await import('./describe.ts');
      return describeScripts(paths, readScript, files['incline.dart']!);
    },
  };
}
