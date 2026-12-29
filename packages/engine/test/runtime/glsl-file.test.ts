import { describe, expect, test } from 'vitest';
import { readGlsl } from '../../src/runtime/files/glsl-file.ts';

const APPLY = 'vec4 apply(vec4 color, vec2 uv) {\n  return color;\n}\n';
const read = (text: string) => readGlsl('a.glsl', text + APPLY, null);

describe('a shader that is written in GLSL', () => {
  test('has its uniforms as settings, with the value and range in the comment after them', () => {
    const { settings, size } = read('uniform float amount; // = 0.5 [0, 2]\nuniform vec2 shift; // = 1, -0.5\nuniform highp vec3 tint; // = #ff0000\nuniform vec4 glow; // = #0000FF\nuniform float plain;\n');
    expect(settings).toEqual([
      { name: 'amount', offset: 0, count: 1, first: 0.5, range: [0, 2] },
      { name: 'shift', offset: 2, count: 2, first: [1, -0.5], range: undefined },
      { name: 'tint', offset: 4, count: 3, first: [1, 0, 0], range: undefined },
      { name: 'glow', offset: 8, count: 4, first: [0, 0, 1, 1], range: undefined },
      { name: 'plain', offset: 12, count: 1, first: undefined, range: undefined },
    ]);
    expect(size).toBe(16);
  });

  test('has its textures by their names, each with room for a sampler', () => {
    const { textures, glNames } = read('uniform sampler2D ramp;\nuniform float a, b;\nuniform lowp sampler2D mask;\n');
    expect(textures).toEqual([{ name: 'ramp', binding: 1, sampler: 2 }, { name: 'mask', binding: 3, sampler: 4 }]);
    expect(glNames![1]).toMatchObject({ 1: 'ramp', 3: 'mask' });
  });

  test('is a whole program for WebGL2, in which each line of the author is one line', () => {
    const { glsl, wgsl } = read('#version 300 es\n// uniform float no;\nuniform float amount; // = 1\n');
    expect(wgsl).toBeNull();
    expect(glsl!.startsWith('#version 300 es\n')).toBe(true);
    expect(glsl!.match(/#version/g)).toHaveLength(1);
    expect(glsl).toContain('{ float amount; };');
    expect(glsl).toContain('void main() {');
    const lines = glsl!.split('\n');
    const at = lines.indexOf('// uniform float no;');
    expect(lines[at + 2]).toBe(APPLY.split('\n')[0]);
  });

  test('says at which line it has something that can’t work', () => {
    const fails = (text: string) => expect(() => readGlsl('a.glsl', text, null));
    fails('uniform float a;\n').toThrow('a.glsl: must have a function "vec4 apply(vec4 color, vec2 uv)"');
    fails(`${APPLY}\n\nvoid main() {}\n`).toThrow('(line 6, column 1)');
    fails(`\nuniform int count;\n${APPLY}`).toThrow(/"count".*float, vec2, vec3, vec4 or sampler2D.*\(line 2, column 1\)/);
    fails(`uniform float all[4];\n${APPLY}`).toThrow(/"all\[4\]".*\(line 1, column 1\)/);
    fails(`layout(std140) uniform Mine { float a; };\n${APPLY}`).toThrow(/block "Mine".*\(line 1, column 1\)/);
  });
});
