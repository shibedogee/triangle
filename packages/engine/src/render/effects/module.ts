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
