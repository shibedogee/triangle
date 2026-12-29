// Writes the GLSL beside shader files: `node packages/shaders/src/convert.ts shaders/fade.wgsl ...`
import { readFileSync, writeFileSync } from 'node:fs';
import { shaderToGlsl } from './index.ts';

for (const file of process.argv.slice(2)) {
  writeFileSync(`${file}.glsl`, shaderToGlsl(readFileSync(file, 'utf8')));
}
