/** Plays a project in a runtime and in Chrome with the same code at its side, for comparing the two. */
import { createServer } from 'node:http';
import { join } from 'node:path';
import { dartTools } from '@triangle/dart/node';
import * as esbuild from 'esbuild';
import { chromium } from 'playwright';
import config from '../../../playwright.config.ts';
import { openFolder } from '../../export/src/folder.ts';
import { exportGame } from '../../export/src/index.ts';
import { type FileSource, readGame } from '../../export/src/project.ts';
import { packCode, root, runPack } from './native.ts';

interface Play {
  readonly source: FileSource;
  /** Code that makes `const drive = async (game, give, incline) => …`. What it gives, as bytes, is the result. */
  readonly drive: string;
  readonly width: number;
  readonly height: number;
  /** Seconds that it may take. */
  readonly patience?: number;
  /** More variables of the environment. */
  readonly env?: Readonly<Record<string, string>>;
}

/** Numbers that look random but aren't, from before the engine loads. */
const NUMBERS = 'let seed = 12345; Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;';

export const openProject = (folder: string): FileSource => openFolder(folder, (name) => name.startsWith('.') || ['node_modules', 'dist', 'build'].includes(name));

/** `command` starts the runtime. */
export async function playInRuntime(command: string, { source, drive, width, height, patience = 40, env = {} }: Play): Promise<Buffer[]> {
  const game = await readGame({ esbuild, dart: dartTools, source, projectFile: 'project.triangle', minify: false, sourceMap: 'none', incline: './engine.js', onlyUsed: false, needed: {}, needsGlsl: () => false, needsWgsl: () => true });
  const listed = [...game.files.keys()].filter((path) => !game.made.has(path));
  const entry = `
    import 'test:numbers';
    ${drive}
    import * as incline from './engine.js';
    import { loadScript } from 'test:scripts';
    incline.startNative({ project: 'project.triangle', loadScript, debug: true }).then(async (game) => {
      let index = 0;
      if (game !== null) await drive(game, (data) => nativeSave('result.' + String(index++).padStart(4, '0'), data), incline);
    }).catch((error) => nativeLog(4, String(error?.stack ?? error))).finally(() => nativeClose());`;
  const files = new Map<string, Uint8Array>([...game.files, ['project.triangle', new TextEncoder().encode(JSON.stringify({ ...game.json, files: listed }))]]);
  const pack = await packCode(entry, { files, modules: { 'test:numbers': NUMBERS, 'test:scripts': game.scripts.code }, width, height });
  const saved = await runPack(pack, command.split(' '), patience, env);
  return [...saved].filter(([name]) => name.startsWith('result.')).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, data]) => data);
}

export async function playInChrome({ source, drive, width, height, patience = 40, env = {} }: Play): Promise<Buffer[]> {
  const { files } = await exportGame({ esbuild, dart: dartTools, source, engine: openFolder(join(root, 'packages/export/dist')), renderer: 'webgpu', debug: true });
  const types: Readonly<Record<string, string>> = { js: 'text/javascript', html: 'text/html', wasm: 'application/wasm' };
  const page = `<!doctype html><style>canvas { width: ${width}px; height: ${height}px }</style><canvas></canvas><script>${NUMBERS}</script><script type="module">
    ${drive}
    import { startGame } from './engine/player.js';
    import * as incline from './engine/incline.js';
    import { loadScript } from './scripts.js';
    const results = [];
    startGame({ canvas: document.querySelector('canvas'), project: 'game/project.triangle', loadScript, debug: true, renderer: 'webgpu' })
      .then((game) => drive(game, async (data) => results.push([...data]), incline))
      .then(() => { window.results = results; }, (error) => { window.results = []; console.error(error); });
  </script>`;
  const server = createServer(({ url }, response) => {
    const path = decodeURIComponent(new URL(url!, 'http://localhost').pathname.slice(1));
    const data = path === '' ? page : files.get(path);
    response.writeHead(data === undefined ? 404 : 200, { 'content-type': types[path === '' ? 'html' : path.split('.').at(-1)!] ?? 'application/octet-stream' }).end(data);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const options = config.use!.launchOptions!;
  const browser = await chromium.launch({ ...options, env: { ...(process.env as Record<string, string>), ...env }, args: [...(options.args ?? []), '--autoplay-policy=no-user-gesture-required'], ignoreDefaultArgs: ['--mute-audio'] });
  try {
    const tab = await browser.newPage();
    tab.on('console', (message) => ['error', 'warning'].includes(message.type()) && !/favicon|GPU stall/.test(message.location().url + message.text()) && console.log(`Chrome: ${message.text()}`));
    await tab.goto(`http://127.0.0.1:${(server.address() as { port: number }).port}/`);
    const results = await (await tab.waitForFunction(() => (window as { results?: number[][] }).results, null, { timeout: patience * 1000 })).jsonValue();
    return results!.map((result) => Buffer.from(result));
  } finally {
    await browser.close();
    server.close();
  }
}
