import { parseWgsl, validate } from 'naga-wasm';
import { describe, expect, test } from 'vitest';
import { readShader } from '../../engine/src/runtime/files/shader-file.ts';
import { codeOf, SAMPLES } from '../../editor/src/shader/graph.ts';
import { readGlsl } from '../../engine/src/runtime/files/glsl-file.ts';
import { glslFromWgsl, glslToWgsl, ShaderError } from '../src/index.ts';

const apply = (body: string, before = ''): string => `${before}vec4 apply(vec4 color, vec2 uv) {\n${body}\n}\n`;
const check = (wgsl: string): void => { validate(parseWgsl(wgsl)); };

describe('GLSL by hand, for WebGPU', () => {
  test('becomes a whole module with the bindings that the engine fills', () => {
    const wgsl = glslToWgsl('a.glsl', apply('  float gray = dot(color.rgb, vec3(0.3, 0.6, 0.1));\n  return vec4(mix(color.rgb, texture(ramp, vec2(gray, 0.5)).rgb * tint, strength), color.a) + picture(uv + 0.1) * pictureSize().x;', 'uniform float strength; // = 1 [0, 1]\nuniform vec3 tint;\nuniform sampler2D ramp;\n'));
    check(wgsl);
    expect(wgsl).toMatch(/@group\(1\) @binding\(0\)\s*var<uniform> \w+: TriangleSettings;/);
    expect(wgsl).toMatch(/@group\(1\) @binding\(1\)\s*var \w+: texture_2d<f32>;/);
    expect(wgsl).toMatch(/@group\(1\) @binding\(2\)\s*var \w+: sampler;/);
    expect(wgsl).toContain('fn triangle_vertex(@location(0) aCorner: vec2f)');
    expect(wgsl).toMatch(/@fragment\s+fn triangle_fragment\(/);
  });

  test('can use what is usual in GLSL', () => {
    const usual = {
      precision: apply('  lowp float a = 1.0;\n  return color * a;', 'precision mediump float;\nfloat own(highp float x) { return x; }\n'),
      macros: apply('  return color * sin(TAU * uv.x);', '#define TAU 6.2831\n'),
      'a changed parameter': apply('  turn(uv, 0.5);\n  color.rgb *= mod(uv.x, 0.5);\n  return color;', 'void turn(inout vec2 p, float a) { p = mat2(cos(a), -sin(a), sin(a), cos(a)) * p; }\n'),
      loops: apply('  for (int i = 0; i < 3; i++) { if (i == 1) continue; color += picture(uv * float(i)); }\n  return color / 3.0;'),
      'the place on the screen': apply('  return color * fract(gl_FragCoord.x);'),
      'the size of a texture': apply('  return texelFetch(ramp, ivec2(uv * vec2(textureSize(ramp, 0))), 0);', 'uniform sampler2D ramp;\n'),
      'a texture in a branch': apply('  if (color.r > 0.5) return texture(ramp, uv);\n  return color;', 'uniform sampler2D ramp;\n'),
      discard: apply('  if (uv.x < 0.5) discard;\n  return color;'),
      'words that WGSL keeps for itself': apply('  float target = 1.0;\n  float fn = target;\n  return color * fn * var;', 'uniform float var;\n'),
    };
    for (const [name, text] of Object.entries(usual)) expect(() => check(glslToWgsl('a.glsl', text)), name).not.toThrow();
  });

  test('says the line of the author where it can’t', () => {
    const at = (text: string) => { try { glslToWgsl('a.glsl', text); } catch (error) { return error as ShaderError; } throw new Error('It can'); };
    expect(at(apply('  float a = 1.0;\n  return colour;', 'uniform float strength;\n'))).toMatchObject({ name: 'ShaderError', line: 4, column: 10, message: expect.stringContaining('colour') });
    // naga itself only says that the whole function is wrong.
    expect(at(apply('  float b = 1.0;\n  vec3 a = color;\n  return color;', 'float two(float x) { return x; }\n'))).toMatchObject({ line: 4, column: 8, message: 'The value has another type than what it is for (line 4, column 8)' });
    expect(at(apply('  return color.rgb;'))).toMatchObject({ line: 2, message: 'What is returned has another type than the function (line 2, column 15)' });
    expect(at(apply('  return color + uv;'))).toMatchObject({ line: 2, column: 10, message: 'Add can’t work with vec4 and vec2 (line 2, column 10)' });
    expect(at(apply('  return blur(ramp, uv);', 'uniform sampler2D ramp;\nvec4 blur(sampler2D from, vec2 uv) {\n  return texture(from, uv);\n}\n'))).toMatchObject({ line: 2, column: 11, message: 'A function can’t take a texture there. Use the texture by its name in the function (line 2, column 11)' });
    expect(at(apply('  float a = 1.0\n  return color;'))).toMatchObject({ line: 3, message: 'Expected “,” or “;”, found “return” (line 3, column 3)' });
  });
});

describe('the GLSL of a shader, to go on with by hand', () => {
  const plain = `struct Settings {
  strength: f32, // = 1 [0, 1]
  tint: vec3f, // = #FF0000
}
@group(1) @binding(0) var<uniform> settings: Settings;
@group(1) @binding(1) var ramp: texture_2d<f32>;
@group(1) @binding(2) var rampSampler: sampler;

fn apply(color: vec4f, uv: vec2f) -> vec4f {
  let gray = dot(color.rgb, vec3f(0.299, 0.587, 0.114));
  let strength = settings.strength * 0.5;
  let light = textureSample(ramp, rampSampler, vec2f(gray, 0.5));
  return vec4f(mix(color.rgb, light.rgb * settings.tint, strength + settings.strength), color.a) + picture(uv);
}
`;

  test('has only what the author wrote, by the names of the author', () => {
    const { glsl, renamed } = glslFromWgsl('a.wgsl', plain);
    expect(renamed).toEqual([]);
    expect(glsl).not.toMatch(/triangle|_group_|#version|void main|\bstruct\b|\b_e\d+ = \w+;/i);
    expect(glsl).toContain('uniform float strength; // = 1 [0, 1]\nuniform vec3 tint; // = #FF0000\nuniform sampler2D ramp;\n');
    expect(glsl).toContain('vec4 apply(vec4 color, vec2 uv) {');
    expect(glsl).toContain('float gray = dot(color.xyz, vec3(0.299, 0.587, 0.114));');
    // The author has a variable with the name of a setting.
    expect(glsl).toMatch(/float strength_\w+ = \(strength \* 0\.5\);/);
  });

  test('is read like any other, with the same settings, and leads back to WebGPU', () => {
    for (const [name, wgsl] of [['plain', plain], ...Object.entries(SAMPLES).map(([name, { graph }]) => [name, codeOf(graph)] as const)] as const) {
      const { glsl } = glslFromWgsl('a.wgsl', wgsl);
      const before = readShader('a.wgsl', wgsl, null);
      const after = readGlsl('a.wgsl.glsl', glsl, null);
      expect(after.settings, name).toEqual(before.settings);
      expect(after.textures.map((each) => each.name), name).toEqual(before.textures.map((each) => each.name));
      check(glslToWgsl('a.wgsl.glsl', glsl));
    }
  });

  test('tells of settings whose names GLSL doesn’t allow', () => {
    const { glsl, renamed } = glslFromWgsl('a.wgsl', plain.replaceAll('tint', 'input'));
    expect(renamed).toEqual([{ from: 'input', to: 'input_' }]);
    expect(glsl).toContain('uniform vec3 input_;');
  });
});
