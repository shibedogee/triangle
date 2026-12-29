// Writes the GLSL of the engine's own effects and lights. Run it with `npm run shaders`.
import { writeFileSync } from 'node:fs';
import { effectModule } from '../../engine/src/render/effects/module.ts';
import { LIBRARY } from '../../engine/src/render/effects/library.ts';
import { LIGHTING } from '../../engine/src/render/lighting/module.ts';
import { PARTICLES } from '../../engine/src/render/particles/module.ts';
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

export function lightingFile(): string {
  const entries = Object.entries(LIGHTING).map(([name, module]) => `  ${name}: \`${toGlsl(module)}\`,\n`);
  return `// Made by \`npm run shaders\` from module.ts. Don't change it by hand.
import type { LightingName } from './module.ts';

export const LIGHTING_GLSL: Readonly<Record<LightingName, string>> = {
${entries.join('')}};
`;
}

export function particlesFile(): string {
  return `// Made by \`npm run shaders\` from module.ts. Don't change it by hand.
export const PARTICLES_GLSL = {
  vertex: \`${toGlsl(PARTICLES, PARTICLES, 'vertex')}\`,
  fragment: \`${toGlsl(PARTICLES)}\`,
} as const;
`;
}

if (process.argv[1]?.endsWith('build-library.ts')) {
  writeFileSync(new URL('../../engine/src/render/effects/library.glsl.ts', import.meta.url), libraryFile());
  writeFileSync(new URL('../../engine/src/render/lighting/module.glsl.ts', import.meta.url), lightingFile());
  writeFileSync(new URL('../../engine/src/render/particles/module.glsl.ts', import.meta.url), particlesFile());
}
