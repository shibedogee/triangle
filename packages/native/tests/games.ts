/**
 * `node packages/native/tests/games.ts --runtime "<command>" [--seconds 0,1,3] <project folder…>`: plays games in a runtime
 * and in Chrome without anybody pressing a key, and says how far their pictures are apart at some moments. The pictures are
 * in test-results/native. Letters are drawn by the runtime, so they are never quite the same.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { dartTools } from '@triangle/dart/node';
import * as esbuild from 'esbuild';
import { chromium } from 'playwright';
import { PNG } from '../../../tests/render/png.ts';
import config from '../../../playwright.config.ts';
import { openFolder } from '../../export/src/folder.ts';
import { exportGame } from '../../export/src/index.ts';
import { readGame } from '../../export/src/project.ts';
import { packCode, root, runPack } from './native.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { runtime: { type: 'string' }, seconds: { type: 'string' }, size: { type: 'string' } } });
const seconds = (values.seconds ?? '0.1,1,3').split(',').map(Number);
const [width, height] = (values.size ?? '640x360').split('x').map(Number) as [number, number];

/** The same in both: numbers that look random but aren't, from before the engine loads, and time that passes in equal steps. */
const numbers = 'let seed = 12345; Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;';
const drive = `
const drive = async (game, give) => {
  game.pause();
  let frame = 0;
  for (const second of ${JSON.stringify(seconds)}) {
    for (; frame < Math.round(second * 60); frame++) game.advance(1 / 60);
    const { data } = await game.capture({ width: ${width}, height: ${height} });
    await give(data);
  }
};`;

const sourceOf = (folder: string) => openFolder(folder, (name) => name.startsWith('.') || ['node_modules', 'dist', 'build'].includes(name));

async function inRuntime(folder: string): Promise<Buffer[]> {
  const game = await readGame({ esbuild, dart: dartTools, source: sourceOf(folder), projectFile: 'project.triangle', minify: false, sourceMap: 'none', incline: './engine.js', onlyUsed: false, needed: {}, needsGlsl: () => false, needsWgsl: () => true });
  const listed = [...game.files.keys()].filter((path) => !game.made.has(path));
  const entry = `
    import 'test:numbers';
    ${drive}
    import { startNative } from './engine.js';
    import { loadScript } from 'test:scripts';
    startNative({ project: 'project.triangle', loadScript, debug: true }).then(async (game) => {
      let index = 0;
      if (game !== null) await drive(game, (data) => nativeSave('picture.' + index++, data));
    }).catch((error) => nativeLog(4, String(error?.stack ?? error))).finally(() => nativeClose());`;
  const files = new Map<string, Uint8Array>([...game.files, ['project.triangle', new TextEncoder().encode(JSON.stringify({ ...game.json, files: listed }))]]);
  const saved = await runPack(await packCode(entry, { files, modules: { 'test:numbers': numbers, 'test:scripts': game.scripts.code }, width, height }), values.runtime!.split(' '), 40);
  return seconds.map((_, index) => saved.get(`picture.${index}`) ?? Buffer.alloc(0));
}

async function inChrome(folder: string): Promise<Buffer[]> {
  const { files } = await exportGame({ esbuild, dart: dartTools, source: sourceOf(folder), engine: openFolder(join(root, 'packages/export/dist')), renderer: 'webgpu', debug: true });
  const types: Readonly<Record<string, string>> = { js: 'text/javascript', html: 'text/html', wasm: 'application/wasm' };
  const page = `<!doctype html><style>canvas { width: ${width}px; height: ${height}px }</style><canvas></canvas><script>${numbers}</script><script type="module">
    ${drive}
    import { startGame } from './engine/player.js';
    import { loadScript } from './scripts.js';
    const pictures = [];
    startGame({ canvas: document.querySelector('canvas'), project: 'game/project.triangle', loadScript, debug: true, renderer: 'webgpu' })
      .then((game) => drive(game, async (data) => pictures.push([...data])))
      .then(() => { window.pictures = pictures; }, (error) => { window.pictures = []; console.error(error); });
  </script>`;
  const server = createServer(({ url }, response) => {
    const path = decodeURIComponent(new URL(url!, 'http://localhost').pathname.slice(1));
    const data = path === '' ? page : files.get(path);
    response.writeHead(data === undefined ? 404 : 200, { 'content-type': types[path === '' ? 'html' : path.split('.').at(-1)!] ?? 'application/octet-stream' }).end(data);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const browser = await chromium.launch(config.use!.launchOptions);
  try {
    const tab = await browser.newPage();
    tab.on('console', (message) => ['error', 'warning'].includes(message.type()) && !/favicon|GPU stall/.test(message.location().url + message.text()) && console.log(`Chrome: ${message.text()}`));
    await tab.goto(`http://127.0.0.1:${(server.address() as { port: number }).port}/`);
    const pictures = await (await tab.waitForFunction(() => (window as { pictures?: number[][] }).pictures, null, { timeout: 40_000 })).jsonValue();
    return pictures!.map((picture) => Buffer.from(picture));
  } finally {
    await browser.close();
    server.close();
  }
}

mkdirSync(`${root}/test-results/native`, { recursive: true });
for (const folder of positionals.map((path) => resolve(path))) {
  const [ours, theirs] = await Promise.all([inRuntime(folder), inChrome(folder)]);
  for (const [index, second] of seconds.entries()) {
    const [one, other] = [ours[index]!, theirs[index] ?? Buffer.alloc(0)];
    const name = `${basename(folder)} ${second}`;
    if (one.length !== width * height * 4 || other.length !== one.length) {
      console.log(`${name} s: missing ${one.length === 0 ? 'in the runtime' : 'in Chrome'}`);
      continue;
    }
    let [worst, count] = [0, 0];
    const marks = new Uint8Array(one.length).fill(255);
    for (let i = 0; i < one.length; i += 4) {
      const most = Math.max(...[0, 1, 2].map((channel) => Math.abs(one[i + channel]! - other[i + channel]!)));
      worst = Math.max(worst, most);
      if (most > 6) count++;
      marks.fill(most > 6 ? 255 : most * 20, i, i + 3);
    }
    writeFileSync(`${root}/test-results/native/${name}.png`, PNG(width, height * 3, [...one, ...other, ...marks]));
    console.log(`${name} s: ${((count / width / height) * 100).toFixed(2)} % of the pixels differ, at most by ${worst}`);
  }
}
process.exit(0);
