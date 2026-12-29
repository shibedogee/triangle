/**
 * The shader that moves and draws particles, written in WGSL.
 *
 * Each particle is one instance of a rectangle, and says how it was when it came to life. Since
 * nothing but a steady acceleration acts on it, where it is now follows from that and its age. So
 * nothing has to be kept or computed between frames, and WebGL2 can do the same as WebGPU.
 *
 * After a change, run `npm run shaders`, which makes the GLSL in `module.glsl.ts` for WebGL2.
 */

/** The most values that a ramp over the life can have. */
export const STOPS = 16;
/** Numbers in `Field`. */
export const FIELD_SIZE = 20 + 4 * STOPS + STOPS;

export const VERTEX_ENTRY = 'triangle_vertex';
export const FRAGMENT_ENTRY = 'triangle_fragment';

/** The attributes in the order of their locations. In the GLSL, naga names them `_p2vs_location0` and so on. */
export const ATTRIBUTES = ['aCorner', 'aStart', 'aLife'] as const;

export const PARTICLES = `
struct Field {
  // From meters to what is drawn on, which goes from -1 to 1. A row each for x and y. The last number of
  // the first one is how far apart the lines are that particles are drawn on, or 0 for none.
  right: vec4f,
  up: vec4f,
  // Premultiplied when it is used.
  tint: vec4f,
  acceleration: vec2f,
  // Half the size of the rectangle if its longer side is 1.
  middle: vec2f,
  time: f32,
  // How many values each ramp has.
  sizes: f32,
  colors: f32,
  alphas: f32,
  // Red, green and blue from 0 to 255 of one ramp, and 0 to 1 of the other.
  looks: array<vec4f, ${STOPS}>,
  size: array<vec4f, ${STOPS / 4}>,
}
@group(0) @binding(0) var<uniform> field: Field;
@group(0) @binding(1) var picture: texture_2d<f32>;
@group(0) @binding(2) var pictureSampler: sampler;

struct Corner {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) color: vec4f,
}

// Between which two values a ramp is, and in the fraction, how far.
fn between(part: f32, values: f32) -> f32 {
  return part * max(values - 1.0, 0.0);
}

fn sizeAt(index: i32) -> f32 {
  return field.size[index / 4][index % 4];
}

@vertex
fn ${VERTEX_ENTRY}(
  @location(0) aCorner: vec2f,
  // Where it came to life, and how fast it was.
  @location(1) aStart: vec4f,
  // Its turn, how fast it turns, when it came to life, and for how long.
  @location(2) aLife: vec4f,
) -> Corner {
  let age = max(field.time - aLife.z, 0.0);
  // All corners are at the same place, so nothing is drawn.
  if (age >= aLife.w) { return Corner(vec4f(2.0, 2.0, 0.0, 1.0), vec2f(0.0), vec4f(0.0)); }
  let part = age / aLife.w;

  let last = ${STOPS - 1};
  let sizes = between(part, field.sizes);
  let size = mix(sizeAt(i32(sizes)), sizeAt(min(i32(sizes) + 1, last)), fract(sizes));
  let colors = between(part, field.colors);
  let rgb = mix(field.looks[i32(colors)].rgb, field.looks[min(i32(colors) + 1, last)].rgb, fract(colors));
  let alphas = between(part, field.alphas);
  let alpha = mix(field.looks[i32(alphas)].a, field.looks[min(i32(alphas) + 1, last)].a, fract(alphas));

  let turn = aLife.x + aLife.y * age;
  let corner = (2.0 * aCorner - 1.0) * field.middle * size;
  let turned = vec2f(corner.x * cos(turn) - corner.y * sin(turn), corner.x * sin(turn) + corner.y * cos(turn));
  var middle = aStart.xy + (aStart.zw + field.acceleration * age * 0.5) * age;
  let grid = field.right.w;
  if (grid > 0.0 && turn == 0.0) {
    // As in pixel-grid.ts.
    let half = field.middle * size;
    middle = floor((middle - half) / grid + 0.501) * grid + half;
  }
  let place = vec3f(middle + turned, 1.0);

  // In steps of a byte, as the colors of everything else are.
  let color = vec4f(floor(rgb + 0.5), floor(clamp(alpha, 0.0, 1.0) * 255.0 + 0.5)) / 255.0 * field.tint;
  let position = vec4f(dot(field.right.xyz, place), dot(field.up.xyz, place), 0.0, 1.0);
  return Corner(position, aCorner, vec4f(color.rgb * color.a, color.a));
}

@fragment
fn ${FRAGMENT_ENTRY}(corner: Corner) -> @location(0) vec4f {
  return textureSampleLevel(picture, pictureSampler, corner.uv, 0.0) * corner.color;
}
`;
