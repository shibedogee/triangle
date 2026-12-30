/** Builds code against the engine's sources and runs it in a runtime, for comparing it with a browser. */
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import * as esbuild from 'esbuild';
import { packFiles } from '../../export/src/native.ts';

export const root = resolve(import.meta.dirname, '../../..');

/** What the tests in the browser import, with the renderer of the runtime in its place. */
const plugin = (modules: Readonly<Record<string, string>>): esbuild.Plugin => ({
  name: 'native-tests',
  setup(build) {
    build.onResolve({ filter: /^\.\/engine\.js$/ }, () => ({ path: join(root, 'packages/engine/src/native.ts') }));
    build.onResolve({ filter: /^test:/ }, ({ path }) => ({ path, namespace: 'test' }));
    build.onLoad({ filter: /.*/, namespace: 'test' }, ({ path }) => ({ contents: modules[path]!, loader: 'js', resolveDir: root }));
    build.onResolve({ filter: /\?worker&url$/ }, () => ({ path: 'worklet', namespace: 'empty' }));
    build.onLoad({ filter: /.*/, namespace: 'empty' }, () => ({ contents: 'export default "";' }));
    build.onResolve({ filter: /\?raw$/ }, ({ path, resolveDir }) => ({ path: join(resolveDir, path.slice(0, -4)), namespace: 'raw' }));
    build.onLoad({ filter: /.*/, namespace: 'raw' }, ({ path }) => ({ contents: readFileSync(path), loader: 'text' }));
    build.onResolve({ filter: /\/render\/index\.ts$/ }, ({ importer, path, resolveDir }) => (importer.includes('/tests/') ? { path: join(resolveDir, path), namespace: 'render' } : null));
    build.onLoad({ filter: /.*/, namespace: 'render' }, ({ path }) => ({
      contents: `export * from ${JSON.stringify(path)};
        import { NativeRenderer } from ${JSON.stringify(join(root, 'packages/engine/src/native/renderer.ts'))};
        export const createRenderer = async (canvas) => new NativeRenderer(canvas);`,
      resolveDir: root,
      loader: 'ts',
    }));
    build.onLoad({ filter: /box2d\/src\/index\.ts$/ }, ({ path }) => ({ contents: readFileSync(path, 'utf8').replace(/new URL\('[^']+\.wasm', import\.meta\.url\)/g, "''"), loader: 'ts' }));
  },
});

interface Pack {
  /** Files of the game, by path. */
  readonly files?: ReadonlyMap<string, Uint8Array>;
  /** Code that `entry` imports, by names that begin with `test:`. */
  readonly modules?: Readonly<Record<string, string>>;
  readonly width?: number;
  readonly height?: number;
}

/** `entry` is TypeScript in the folder of the repository. */
export async function packCode(entry: string, { files = new Map(), modules = {}, width = 640, height = 360 }: Pack = {}): Promise<Uint8Array> {
  const { outputFiles } = await esbuild.build({
    stdin: { contents: `import './packages/engine/src/native/globals-first.ts';\n${entry}`, resolveDir: root, loader: 'ts' },
    ...{ bundle: true, write: false, format: 'iife', target: 'es2024', platform: 'neutral', logLevel: 'error', mainFields: ['module', 'main'] },
    plugins: [plugin(modules)],
  });
  const all = new Map([...files, ['game.js', outputFiles![0]!.contents], ['triangle/box2d.wasm', readFileSync(join(root, 'packages/box2d/dist/box2d-simd.wasm'))]]);
  return packFiles({ id: 'triangle-test', title: 'Triangle test', version: '', width, height }, all);
}

/** Runs a pack until it ends, and gives what it saved by name. `program` is a runtime, as a command with its arguments. */
export async function runPack(pack: Uint8Array, program: readonly string[], seconds = 60, env: Readonly<Record<string, string>> = {}): Promise<Map<string, Buffer>> {
  const home = mkdtempSync(join(tmpdir(), 'triangle-'));
  const path = join(home, 'test.pack');
  writeFileSync(path, pack);
  const [command, ...args] = program;
  let output = '';
  const code = await new Promise<number | string>((done) => {
    const child = spawn(command!, [...args, '--game', path], { env: { ...process.env, HOME: home, XDG_DATA_HOME: home, ...env } });
    const timer = setTimeout(() => child.kill('SIGKILL'), seconds * 1000);
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => (output += data));
    child.on('exit', (code, signal) => (clearTimeout(timer), done(code ?? signal ?? '')));
  });
  const folder = join(home, 'triangle-test/saves');
  const saved = new Map<string, Buffer>();
  try {
    for (const name of readdirSync(folder)) saved.set(name, readFileSync(join(folder, name)));
  } catch {}
  rmSync(home, { recursive: true });
  if (code !== 0 || process.env.VERBOSE) console.log(`The runtime ended with ${code}:\n${output}`);
  return saved;
}
