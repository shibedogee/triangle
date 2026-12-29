// Writes the GLSL of the engine's own effects. Run it with `npm run shaders`.
import { writeFileSync } from 'node:fs';
import { effectModule } from '../../engine/src/render/effects/module.ts';
import { LIBRARY } from '../../engine/src/render/effects/library.ts';
import { toGlsl } from './index.ts';

export function libraryFile(): string {
  const entries = Object.entries(LIBRARY).map(
    ([name, apply]) => `  ${name}: \`${toGlsl(effectModule(apply, true), apply)}\`,\n`,
  );
  return `// Made by \`npm run shaders\` from library.ts. Don't change it by hand.
import type { LibraryName } from './library.ts';

export const LIBRARY_GLSL: Readonly<Record<LibraryName, string>> = {
${entries.join('')}};
`;
}

if (process.argv[1]?.endsWith('build-library.ts')) {
  writeFileSync(new URL('../../engine/src/render/effects/library.glsl.ts', import.meta.url), libraryFile());
}
