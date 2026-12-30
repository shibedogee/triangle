import type { PassPlace, PixelSize } from '../paintDevice.ts';

/**
 * What an effect finds around its `apply` function. An effect draws an area of whole pixels, from a
 * texture that has the same area in its top left corner. The area can be larger than the picture
 * itself, to make room for a glow, or smaller, when the rest can't be seen.
 */
const HEAD = `
struct TrianglePass {
  // In pixels: where the area starts in the picture, and the sizes of the area and the picture.
  place: vec2f,
  area: vec2f,
  whole: vec2f,
  // The size of one pixel in the texture, from 0 to 1.
  texel: vec2f,
  // Pixels per meter.
  meter: f32,
  // Seconds.
  time: f32,
}
@group(0) @binding(0) var<uniform> triangle_pass: TrianglePass;
@group(0) @binding(1) var triangle_texture: texture_2d<f32>;
@group(0) @binding(2) var triangle_sampler: sampler;

fn triangle_place(uv: vec2f) -> vec2f {
  let pixel = clamp(uv * triangle_pass.whole - triangle_pass.place, vec2f(0.5), triangle_pass.area - 0.5);
  return pixel * triangle_pass.texel;
}

// Premultiplied, as the texture has it.
fn triangle_read(uv: vec2f) -> vec4f {
  return textureSampleLevel(triangle_texture, triangle_sampler, triangle_place(uv), 0.0);
}

fn triangle_straight(color: vec4f) -> vec4f {
  return vec4f(color.rgb / max(color.a, 0.00001), color.a);
}

// The color at another place of the picture, for the shaders of a project.
fn picture(uv: vec2f) -> vec4f {
  return triangle_straight(triangle_read(uv));
}

// The size of the picture in meters.
fn pictureSize() -> vec2f {
  return triangle_pass.whole / triangle_pass.meter;
}
`;

const TAIL = `
struct TriangleCorner {
  @builtin(position) position: vec4f,
  @location(0) corner: vec2f,
}

@vertex
fn triangle_vertex(@location(0) aCorner: vec2f) -> TriangleCorner {
  return TriangleCorner(vec4f(2.0 * aCorner.x - 1.0, 1.0 - 2.0 * aCorner.y, 0.0, 1.0), aCorner);
}

@fragment
fn triangle_fragment(@location(0) corner: vec2f) -> @location(0) vec4f {
  let uv = (corner * triangle_pass.area + triangle_pass.place) / triangle_pass.whole;
`;

/** Its end for the engine's own effects, whose colors are premultiplied. */
const OWN_END = `  return apply(triangle_read(uv), uv);
}
`;

/** Its end for the shaders of a project, whose colors aren't, because that is easier to work with. */
const PROJECT_END = `  let result = apply(picture(uv), uv);
  let alpha = clamp(result.a, 0.0, 1.0);
  return vec4f(clamp(result.rgb, vec3f(0.0), vec3f(1.0)) * alpha, alpha);
}
`;

/** What is around the `apply` of a shader that was written in GLSL by hand: the same as in `HEAD` and `TAIL`. */
export const GLSL_HELP = `vec4 triangle_read(vec2 uv) {
  vec2 pixel = clamp(uv * triangle_pass.whole - triangle_pass.place, vec2(0.5), triangle_pass.area - vec2(0.5));
  return textureLod(triangle_texture, pixel * triangle_pass.texel, 0.0);
}
vec4 picture(vec2 uv) {
  vec4 color = triangle_read(uv);
  return vec4(color.rgb / max(color.a, 0.00001), color.a);
}
vec2 pictureSize() {
  return triangle_pass.whole / triangle_pass.meter;
}
`;
export const GLSL_PASS = 'uniform TrianglePass { vec2 place; vec2 area; vec2 whole; vec2 texel; float meter; float time; } triangle_pass;';
export const GLSL_MAIN = `void main() {
  vec2 uv = (triangle_corner * triangle_pass.area + triangle_pass.place) / triangle_pass.whole;
  vec4 result = apply(picture(uv), uv);
  float alpha = clamp(result.a, 0.0, 1.0);
  triangle_color = vec4(clamp(result.rgb, vec3(0.0), vec3(1.0)) * alpha, alpha);
}
`;

/** The vertex half of a module whose rest is made from GLSL. */
export const VERTEX_MODULE = TAIL.slice(0, TAIL.indexOf('@fragment'));

export const VERTEX_ENTRY = 'triangle_vertex';
export const FRAGMENT_ENTRY = 'triangle_fragment';

/** The whole WGSL module of an effect. The GLSL for WebGL2 is made from the same text. */
export function effectModule(apply: string, isOwn = false): string {
  return `${HEAD}\n${apply}\n${TAIL}${isOwn ? OWN_END : PROJECT_END}`;
}

/**
 * The vertex shader for WebGL2. PixiJS keeps the first row of a texture at the bottom of what
 * WebGL draws, so y isn't turned around here.
 */
export const GL_VERTEX = `#version 300 es
in vec2 aCorner;
out vec2 _vs2fs_location0;
void main() {
  gl_Position = vec4(2.0 * aCorner - 1.0, 0.0, 1.0);
  _vs2fs_location0 = aCorner;
}
`;

/** What naga calls things in the GLSL that it makes. */
export const glName = {
  texture: (group: number, binding: number): string => `_group_${group}_binding_${binding}_fs`,
  block: (struct: string, index: number): string => `${struct}_block_${index}Fragment`,
};

/** Numbers in `TrianglePass`, with the room at its end that both shader languages ask for. */
export const PASS_SIZE = 12;

/** What `TrianglePass` says when an effect reads this texture. */
export const passNumbers = (place: PassPlace, texture: PixelSize): readonly number[] => [
  ...[place.x, place.y, place.width, place.height, place.wholeWidth, place.wholeHeight],
  ...[1 / texture.width, 1 / texture.height, place.meter, place.time],
];
