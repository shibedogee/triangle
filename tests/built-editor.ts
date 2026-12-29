import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';
import type { Page } from '@playwright/test';

/** The editor as it is built, on a plain web server, in a folder. `npm run editor:build` makes it. */
const dist = join(import.meta.dirname, '../packages/editor/dist');
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' };

export interface BuiltEditor {
  readonly address: string;
  close(): void;
}

export async function serveEditor(): Promise<BuiltEditor> {
  const server = createServer(async ({ url = '' }, response) => {
    const path = join(dist, normalize(decodeURIComponent(url).replace(/^\/tools\/triangle\//, '/').replace(/\?.*$/, '').replace(/\/$/, '/index.html')));
    const body = (await stat(path).catch(() => null))?.isFile() ? await readFile(path) : null;
    response.writeHead(body === null ? 404 : 200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/tools/triangle/`, close: () => server.close() };
}

/** Collects the errors and warnings of a page, which should have none. */
export async function problemsOf(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (entry) => {
    const expected = /AudioContext was not allowed to start|GL Driver Message|fonts\.g|Failed to load resource: net|willReadFrequently/.test(entry.text());
    if (['error', 'warning'].includes(entry.type()) && !expected) problems.push(entry.text());
  });
  // The fonts come from elsewhere, and the editor works without them.
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
  return problems;
}
