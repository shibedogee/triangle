import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { libraryFile } from '../src/build-library.ts';
import { shaderToGlsl } from '../src/index.ts';

describe('shaders', () => {
  test('the GLSL of the engine is made from its present WGSL', () => {
    const path = new URL('../../engine/src/render/effects/library.glsl.ts', import.meta.url);
    // If this fails, run `npm run shaders`.
    expect(readFileSync(path, 'utf8')).toBe(libraryFile());
  });

  test('a mistake is told with its place in the file of the author', () => {
    const wgsl = 'fn apply(color: vec4f, uv: vec2f) -> vec4f {\n  return colour;\n}\n';
    expect(() => shaderToGlsl(wgsl)).toThrow(/colour[\s\S]*line 2, column 10/);
  });
});
