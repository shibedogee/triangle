import { GlProgram, GpuProgram, Shader, UniformGroup } from 'pixi.js';
import type { PairProgram } from '../spriteBatcher.ts';
import { FRAGMENT_ENTRY, GL_VERTEX, LIGHTING, type LightingName, SURFACE_SLOTS, VERTEX_ENTRY } from './module.ts';

/** What the painter draws with if there are normal maps in a picture that has lights. */
export type LightingPrograms = Readonly<Record<LightingName, PairProgram>>;

/** `glsl` is null for WebGPU. */
export function makeLightingPrograms(glsl: Readonly<Record<LightingName, string>> | null): LightingPrograms {
  return {
    surface: { shader: makeShader('surface', SURFACE_SLOTS, glsl), slots: SURFACE_SLOTS, needs: 'turn' },
    glow: { shader: makeShader('glow', 2, glsl), slots: 2, needs: 'distance' },
  };
}

function makeShader(name: LightingName, slots: number, glsl: Readonly<Record<LightingName, string>> | null): Shader {
  if (glsl === null) {
    const source = LIGHTING[name];
    const gpuProgram = new GpuProgram({
      name: `triangle-${name}`,
      vertex: { source, entryPoint: VERTEX_ENTRY },
      fragment: { source, entryPoint: FRAGMENT_ENTRY },
    });
    // The batches bring the textures.
    return new Shader({ gpuProgram, groups: {} });
  }
  // PixiJS puts the textures of a batch into the first units, and naga names each by its binding.
  const units = Array.from({ length: slots }, (_, slot) => [`_group_1_binding_${2 * slot}_fs`, { value: slot, type: 'i32' as const }]);
  return new Shader({
    glProgram: new GlProgram({ name: `triangle-${name}`, vertex: GL_VERTEX, fragment: glsl[name], preferredFragmentPrecision: 'highp' }),
    resources: { units: new UniformGroup(Object.fromEntries(units), { isStatic: true }) },
  });
}
