import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { libraryFile, lightingFile, particlesFile } from '../src/build-library.ts';
import { shaderToGlsl } from '../src/index.ts';

describe('shaders', () => {
  test('the GLSL of the engine is made from its present WGSL', () => {
    const read = (path: string): string => readFileSync(new URL(`../../engine/src/render/${path}`, import.meta.url), 'utf8');
    // If this fails, run `npm run shaders`.
    expect(read('effects/library.glsl.ts')).toBe(libraryFile());
    expect(read('lighting/module.glsl.ts')).toBe(lightingFile());
    expect(read('particles/module.glsl.ts')).toBe(particlesFile());
  });

  test('a mistake is told with its place in the file of the author', () => {
    const wgsl = 'fn apply(color: vec4f, uv: vec2f) -> vec4f {\n  return colour;\n}\n';
    expect(() => shaderToGlsl(wgsl)).toThrow(/colour[\s\S]*line 2, column 10/);
  });
});
