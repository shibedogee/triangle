import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { expect, test, type Page, type WebSocketRoute } from '@playwright/test';
import * as esbuild from 'esbuild';
import { openFolder } from '../packages/export/src/folder.ts';
import { exportGame, type ExportOptions } from '../packages/export/src/index.ts';
import { collectProblems } from './render/page.ts';

const root = join(import.meta.dirname, '..');
const TYPES: Record<string, string> = { html: 'text/html', js: 'text/javascript', wasm: 'application/wasm' };

const exportHosted = (options: Partial<ExportOptions> = {}) =>
  exportGame({
    esbuild,
    source: openFolder(join(root, 'games/hosted')),
    engine: openFolder(join(root, 'packages/export/dist')),
    renderer: 'webgl2',
    ...options,
  });

let server: Server | undefined;
test.afterEach(() => {
  server?.close();
  server?.closeAllConnections();
});

/**
 * Serves an exported game under `/site/`, or under `/site/game/` with a page beside it. It is a real
 * server, since `page.route` doesn't see the files that the audio thread loads.
 */
async function serve(page: Page, html: string | null, options: Partial<ExportOptions> = {}): Promise<{ problems: string[]; site: string }> {
  const problems = collectProblems(page);
  const { files } = await exportHosted(options);
  server = createServer(({ url = '' }, response) => {
    const path = decodeURIComponent(new URL(url, 'http://site').pathname.slice('/site/'.length));
    const body = path === '' && html !== null ? html : files.get(html === null ? path : path.replace(/^game\//, ''));
    const type = TYPES[path.slice(path.lastIndexOf('.') + 1)] ?? 'text/html';
    response.writeHead(body === undefined ? 404 : 200, { 'content-type': type }).end(body);
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  return { problems, site: `http://127.0.0.1:${(server.address() as AddressInfo).port}/site` };
}

interface Embedded {
  game: import('../packages/engine/src/embed.ts').Game;
  heard: [string, any][];
}
declare global {
  interface Window {
    embedded: Embedded;
  }
}

test('a web page has a game as a part of it', async ({ page }) => {
  const { problems, site } = await serve(
    page,
    `<!doctype html><p>Above</p><div id="box" style="width: 400px"></div><button>Beside</button>
    <script type="module">
      import { loadGame } from './game/embed.js';
      const heard = [];
      const game = await loadGame(document.querySelector('#box'), {
        state: { player: 'Ada' },
        onMessage: (name, data) => heard.push([name, data]),
      });
      window.embedded = { game, heard };
    </script>`,
  );
  await page.goto(`${site}/`);
  await page.waitForFunction(() => window.embedded?.heard.some(([name]) => name === 'hit'));
  const canvas = page.locator('#box canvas');
  expect(await canvas.boundingBox()).toMatchObject({ width: 400, height: 225 });
  await expect(canvas).toHaveAttribute('aria-label', 'Hosted');
  expect(await page.evaluate(() => window.embedded.heard[0])).toEqual(['hello', { player: 'Ada', connected: true }]);

  // Keys belong to the page until the game is clicked.
  const height = () => page.evaluate(() => {
    const { game } = window.embedded;
    game.pause();
    const before = game.scene.find('Ball')!.body.velocity.y;
    game.advance(1 / 60);
    return game.scene.find('Ball')!.body.velocity.y - before;
  });
  await page.keyboard.press('Space');
  expect(await height()).toBeGreaterThan(-1);
  await canvas.click();
  await page.keyboard.press('Space');
  expect(await height()).toBeLessThan(-1);

  const faster = await page.evaluate(() => {
    const { game } = window.embedded;
    const { velocity } = game.scene.find('Ball')!.body;
    const before = velocity.x;
    game.send('kick', { x: 5, y: 0 });
    return velocity.x - before;
  });
  expect(faster).toBeGreaterThan(1);

  await page.evaluate(() => window.embedded.game.destroy());
  await expect(canvas).toHaveCount(0);
  expect(problems).toEqual([]);
});

/** A program that answers `ready` with `load`, and writes down what else it hears. */
function answer(socket: WebSocketRoute, load: object) {
  const heard: { type: string; name?: string; data?: any }[] = [];
  socket.onMessage((text) => {
    const message = JSON.parse(String(text));
    heard.push(message);
    if (message.type === 'ready') socket.send(JSON.stringify({ type: 'load', data: load }));
  });
  return {
    heard,
    send: (type: string, more: object = {}) => socket.send(JSON.stringify({ type, ...more })),
    of: (type: string, name?: string) => heard.filter((each) => each.type === type && (name === undefined || each.name === name)),
  };
}

for (const shape of ['folder', 'html'] as const) {
  test(`a program controls the game in a browser over a WebSocket, as ${shape}`, async ({ page }) => {
    const { problems, site } = await serve(page, null, { shape });
    let socket!: WebSocketRoute;
    let program!: ReturnType<typeof answer>;
    await page.routeWebSocket(/^ws:\/\/127\.0\.0\.1:\d+\/talk$/, (route) => {
      socket = route;
      program = answer(route, { state: { player: 'Grace' }, paused: true });
    });
    await page.goto(`${site}/index.html?host=/talk`);

    await expect.poll(() => program.of('loaded')).toHaveLength(1);
    expect(program.heard[0]).toEqual({ type: 'ready', data: { protocol: 1 } });
    expect(program.of('loaded')).toEqual([{ type: 'loaded', name: 'Hosted', data: { version: '1.0', renderer: 'webgl2' } }]);
    expect(program.of('progress').at(-1)!.data).toBe(1);
    expect(program.of('message', 'hello')[0]!.data).toEqual({ player: 'Grace', connected: true });
    expect(program.of('message', 'hit')).toEqual([]);

    program.send('start');
    await expect.poll(() => program.of('message', 'hit').length).toBeGreaterThan(0);
    program.send('setState', { data: { hits: 100 } });
    program.send('getState');
    await expect.poll(() => program.of('state').at(0)?.data).toEqual({ player: 'Grace', hits: 100 });
    program.send('resize', { data: { width: 320, height: 200 } });
    await expect.poll(() => page.locator('canvas').boundingBox()).toEqual({ x: 480, y: 260, width: 320, height: 200 });
    program.send('resize');
    await expect.poll(() => page.locator('canvas').boundingBox()).toEqual({ x: 0, y: 0, width: 1280, height: 720 });
    program.send('nonsense');
    await expect.poll(() => program.of('error').at(0)?.data.message).toContain('"nonsense"');
    expect(problems).toEqual([]);

    await socket.close();
    await expect(page.getByRole('alert')).toHaveText('The program that runs this game has ended.');
  });
}

test('a page whose program is not there says so', async ({ page }) => {
  const { site } = await serve(page, null);
  await page.routeWebSocket(/^ws:\/\/127\.0\.0\.1:\d+\/talk$/, (socket) => void socket.close());
  await page.goto(`${site}/index.html?host=ws://evil.test/`);
  await expect(page.getByRole('alert')).toContainText('must be on 127.0.0.1');
});

test('the example program in Python runs a game', async ({ page, playwright }, info) => {
  const problems = collectProblems(page);
  const folder = info.outputPath('game');
  for (const [path, body] of (await exportHosted()).files) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), body);
  }
  const script = join(root, 'packages/host/examples/python/browser_host.py');
  const program = spawn('python3', [script, folder, '--port', '0', '--no-browser'], { stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    const said: string[] = [];
    createInterface(program.stdout).on('line', (line) => said.push(line));
    await expect.poll(() => said[0]).toMatch(/^http:/);
    const address = said[0]!;

    await page.goto(address);
    await expect.poll(() => said.filter((line) => line.startsWith('hit: ')).length).toBeGreaterThan(1);
    expect(said).toContainEqual("Hosted is loaded: {'version': '1.0', 'renderer': 'webgl2'}");
    expect(said).toContainEqual("hello: {'player': 'Python', 'connected': True}");
    expect(problems).toEqual([]);

    const socket = { 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', Upgrade: 'websocket', Connection: 'Upgrade' };
    const stranger = await playwright.request.newContext({ baseURL: address });
    expect((await stranger.get('/host', { headers: { ...socket, Origin: 'http://evil.test' } })).status()).toBe(403);
    expect((await stranger.get('/index.html', { headers: { Host: 'evil.test' } })).status()).toBe(403);
    expect((await stranger.get('/index.html')).status()).toBe(200);
    await stranger.dispose();
  } finally {
    program.kill();
  }
});
