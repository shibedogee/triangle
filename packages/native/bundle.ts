/**
 * `node packages/native/bundle.ts <program> <file…>`: puts files that a runtime needs into its program, which then does
 * without them beside it. `TriangleInside` in include/triangle_native.h says what the program does with them.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { packParts, putInside } from '../export/src/inside.ts';

const [program, ...files] = process.argv.slice(2);
if (program === undefined || files.length === 0) throw new Error('Which program, and which files?');
const parts = await packParts(new Map(files.map((file) => [basename(file), new Uint8Array(readFileSync(file))])));
writeFileSync(program, putInside(readFileSync(program), 'parts', parts));
console.log(`${program} has ${files.length} files inside, which are ${(parts.length / 1e6).toFixed(1)} MB in there`);
