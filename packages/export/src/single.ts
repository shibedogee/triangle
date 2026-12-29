/** Puts a whole game into the code of one page. */
import type { BuildOptions } from '@triangle/scripts';
import type { FileSource } from './project.ts';

const TYPES: Readonly<Record<string, string>> = {
  js: 'text/javascript',
  wasm: 'application/wasm',
  jpg: 'image/jpeg',
  svg: 'image/svg+xml',
};
const PICTURES = ['png', 'jpeg', 'webp', 'gif', 'avif', 'bmp'];

function dataUrl(path: string, data: Uint8Array): string {
  const ending = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  const type = TYPES[ending] ?? (PICTURES.includes(ending) ? `image/${ending}` : 'application/octet-stream');
  let binary = '';
  for (let at = 0; at < data.length; at += 0x8000) {
    binary += String.fromCharCode(...data.subarray(at, at + 0x8000));
  }
  return `data:${type};base64,${btoa(binary)}`;
}

interface SingleOptions {
  readonly esbuild: BuildOptions['esbuild'];
  readonly engine: FileSource;
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly scripts: string;
  readonly projectFile: string;
  /** More settings for `runPage`, as code. */
  readonly settings: string;
  readonly minify: boolean;
  readonly icon: string | null;
}

export async function bundlePage(options: SingleOptions): Promise<{ code: string; iconUrl: string | null }> {
  const { esbuild, engine, files, scripts, projectFile, settings, minify, icon } = options;
  const inside = Object.fromEntries([...files].map(([path, data]) => [path, dataUrl(path, data)]));
  const texts = new Map<string, string>([
    ['scripts.js', scripts],
    ['files.json', JSON.stringify(inside)],
    [
      'start.js',
      `import { runPage } from './engine/page.js';
import { loadScript } from './scripts.js';
import files from './files.json';
await runPage({ project: ${JSON.stringify(projectFile)}, files, loadScript${settings} });
`,
    ],
  ]);
  /** What the engine loads by its address: WebAssembly and the code for the audio thread. */
  const byAddress: [string, string][] = [];
  const paths = await engine.list();
  for (const path of paths) {
    const data = (await engine.read(path))!;
    if (path.endsWith('.wasm') || path.includes('.worklet')) byAddress.push([path, dataUrl(path, data)]);
    else if (path.endsWith('.js')) texts.set(`engine/${path}`, new TextDecoder().decode(data));
  }
  for (const [path, text] of texts) {
    if (!path.startsWith('engine/')) continue;
    let code = text;
    // An address that is whole stays as it is when it is put together with that of the page.
    for (const [name, url] of byAddress) code = code.replaceAll(name, url);
    texts.set(path, code);
  }

  const { outputFiles } = await esbuild.build({
    entryPoints: ['start.js'],
    bundle: true,
    write: false,
    format: 'esm',
    target: 'es2022',
    platform: 'browser',
    charset: 'utf8',
    logLevel: 'silent',
    minify,
    keepNames: false,
    // The scripts bring their map along.
    sourcemap: scripts.includes('sourceMappingURL=data:') ? 'inline' : false,
    sourcesContent: true,
    plugins: [
      {
        name: 'triangle-page',
        setup(build) {
          build.onResolve({ filter: /.*/ }, ({ path, importer }) => {
            if (/^https?:/.test(path)) return { path, external: true };
            const folder = importer.startsWith('engine/') ? 'engine/' : '';
            return { path: folder + path.replace(/^\.\//, ''), namespace: 'page' };
          });
          build.onLoad({ filter: /.*/, namespace: 'page' }, ({ path }) => {
            const contents = texts.get(path);
            if (contents === undefined) return { errors: [{ text: `The engine has no ${path}` }] };
            return { contents, loader: path.endsWith('.json') ? 'json' : 'js' };
          });
        },
      },
    ],
  });
  return { code: outputFiles[0]!.text, iconUrl: icon === null ? null : inside[icon]! };
}
