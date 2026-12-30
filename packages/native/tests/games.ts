/**
 * `node packages/native/tests/games.ts --runtime "<command>" [--seconds 0,1,3] <project folder…>`: plays games in a runtime
 * and in Chrome without anybody pressing a key, and says how far their pictures are apart at some moments. The pictures are
 * in test-results/native. Letters are drawn by the runtime, so they are never quite the same.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { PNG } from '../../../tests/render/png.ts';
import { openProject, playInChrome, playInRuntime } from './both.ts';
import { root } from './native.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { runtime: { type: 'string' }, seconds: { type: 'string' }, size: { type: 'string' } } });
const seconds = (values.seconds ?? '0.1,1,3').split(',').map(Number);
const [width, height] = (values.size ?? '640x360').split('x').map(Number) as [number, number];

/** Time passes in equal steps in both. */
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

mkdirSync(`${root}/test-results/native`, { recursive: true });
for (const folder of positionals.map((path) => resolve(path))) {
  const play = { source: openProject(folder), drive, width, height };
  const [ours, theirs] = await Promise.all([playInRuntime(values.runtime!, play), playInChrome(play)]);
  for (const [index, second] of seconds.entries()) {
    const [one, other] = [ours[index] ?? Buffer.alloc(0), theirs[index] ?? Buffer.alloc(0)];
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
