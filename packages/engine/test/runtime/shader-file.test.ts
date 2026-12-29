import { describe, expect, test } from 'vitest';
import { readShader } from '../../src/runtime/files/shader-file.ts';

const read = (...fields: string[]) => readShader('a.wgsl', `struct Settings {\n${fields.join('\n')}\n}\n@group(1) @binding(0) var<uniform> settings: Settings;\nfn apply(color: vec4f, uv: vec2f) -> vec4f { return color; }`, null).settings;

describe('the settings of a shader', () => {
  test('have the value and range in the comment after them', () => {
    const settings = read('  amount: f32, // = 0.5 [0, 2]', '  shift: vec2f, // = 1, -0.5', '  tint: vec3f, // = #ff0000', '  glow: vec4<f32>, // = #0000FF', '  plain: f32,');
    expect(settings).toEqual([
      { name: 'amount', offset: 0, count: 1, first: 0.5, range: [0, 2] },
      { name: 'shift', offset: 2, count: 2, first: [1, -0.5], range: undefined },
      { name: 'tint', offset: 4, count: 3, first: [1, 0, 0], range: undefined },
      { name: 'glow', offset: 8, count: 4, first: [0, 0, 1, 1], range: undefined },
      { name: 'plain', offset: 12, count: 1, first: undefined, range: undefined },
    ]);
  });

  test('other comments, and values of the wrong size, mean nothing', () => {
    expect(read('  a: f32, // from 0 to 1', '  b: vec2f, // = 3', '  c: f32').map(({ first }) => first)).toEqual([undefined, undefined, undefined]);
  });
});
