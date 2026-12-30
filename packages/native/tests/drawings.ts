/**
 * `node packages/native/tests/drawings.ts <runtime…>`: draws the pictures of tests/render with a runtime and in Chrome,
 * and says how far they are apart. All of them are in test-results/native.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import config from '../../../playwright.config.ts';
import { createServer } from 'vite';
import { PNG } from '../../../tests/render/png.ts';
import { packCode, root, runPack } from './native.ts';

const KINDS = { drawPictures: ['pictures', 96, 64], drawNormals: ['normals', 96, 64], drawParticles: ['particles', 192, 128] } as const;
type Drawn = Record<string, number[] | { mesh: number[]; field: number[] }>;

const entry = `
import { ${Object.keys(KINDS).join(', ')} } from './tests/render/inPage.ts';
globalThis.document = { createElement: () => ({}), body: { append() {} } } as never;
const bytes = (value) => new Uint8Array('mesh' in value ? [...value.mesh, ...value.field] : value);
async function run() {
  for (const [name, draw] of Object.entries({ ${Object.keys(KINDS).join(', ')} })) {
    const start = nativeNow();
    let index = 0;
    for (const [title, pixels] of Object.entries(await draw('webgpu'))) nativeSave(name + '.' + index++, bytes(pixels));
    nativeLog(1, name + ' took ' + (nativeNow() - start).toFixed() + ' ms');
  }
}
globalThis.triangleFrame = () => {};
run().catch((error) => nativeLog(4, String(error) + error.stack)).finally(() => nativeClose());
`;

async function inChrome(): Promise<Record<string, Drawn>> {
  const server = await createServer({ configFile: `${root}/tests/vite.config.ts`, server: { port: 4199, strictPort: true }, logLevel: 'error' });
  await server.listen();
  const browser = await chromium.launch(config.use!.launchOptions);
  try {
    const drawn = await Promise.all(
      Object.keys(KINDS).map(async (name) => {
        const page = await browser.newPage();
        await page.goto('http://127.0.0.1:4199/tests/blank.html');
        return [name, await page.evaluate(async ([name, path]) => ((await import(path!)) as Record<string, (backend: string) => Promise<Drawn>>)[name!]!('webgpu'), [name, '/tests/render/inPage.ts'])] as const;
      }),
    );
    return Object.fromEntries(drawn);
  } finally {
    await browser.close();
    await server.close();
  }
}

const [saved, chrome] = await Promise.all([packCode(entry).then((pack) => runPack(pack, process.argv.slice(2))), inChrome()]);
mkdirSync(`${root}/test-results/native`, { recursive: true });
let wrong = 0;
for (const [name, [title, width, height]] of Object.entries(KINDS)) {
  for (const [index, [picture, value]] of Object.entries(chrome[name]!).entries()) {
    const expected = Array.isArray(value) ? value : [...value.mesh, ...value.field];
    const drawn = saved.get(`${name}.${index}`);
    const rows = Array.isArray(value) ? height : height * 2;
    if (drawn === undefined) {
      wrong++;
      console.log(`${title} ${picture}: missing`);
      continue;
    }
    writeFileSync(`${root}/test-results/native/${title} ${picture}-native.png`, PNG(width, rows, [...drawn]));
    writeFileSync(`${root}/test-results/native/${title} ${picture}-chrome.png`, PNG(width, rows, expected));
    let worst = 0, count = 0;
    for (let i = 0; i < expected.length; i += 4) {
      const most = Math.max(...[0, 1, 2, 3].map((channel) => Math.abs(expected[i + channel]! - drawn[i + channel]!)));
      worst = Math.max(worst, most);
      if (most > 6) count++;
    }
    // Where an edge is right at the middle of a pixel, one of them may draw it and the other not.
    const isWrong = count > (Array.isArray(value) ? 0 : 80);
    if (isWrong) wrong++;
    if (worst > 3) console.log(`${title} ${picture}: ${count} pixels, at most ${worst}${isWrong ? '  <- too much' : ''}`);
  }
}
console.log(wrong === 0 ? 'All pictures are alike' : `${wrong} pictures differ`);
process.exit(wrong === 0 ? 0 : 1);
