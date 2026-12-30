/**
 * The two shaders with which lights use normal maps, written in WGSL.
 *
 * `surface` draws which way everything faces, on a texture of its own. Its colors are:
 * - red and green: where the surface faces to, in the world, times blue
 * - blue: how much of what is seen there has a normal map
 * - alpha: how much is covered, as in any picture
 *
 * `glow` then draws the lights and reads that texture, which has the same pixels.
 *
 * After a change, run `npm run shaders`, which makes the GLSL in `module.glsl.ts` for WebGL2.
 */

/** Textures that `surface` can have at a time. Every device has room for so many. */
export const SURFACE_SLOTS = 16;
/** Stands for the slot of a normal map if there is none. */
export const NO_MAP = 255;
/** Stands for it if the texture is a surface already, which is the picture of a group. */
export const SURFACE = 254;
/** The steps of a full turn. */
export const TURN_STEPS = 32768;
/** The distance of a light goes from 1 up to this. 0 is a light that ignores normal maps. */
export const FARTHEST = 65535;

export const VERTEX_ENTRY = 'triangle_vertex';
export const FRAGMENT_ENTRY = 'triangle_fragment';

/** `GL_VERTEX` is the same for WebGL2. The first struct is what PixiJS gives to every shader. */
export const HEAD = `
struct GlobalUniforms {
  uProjectionMatrix: mat3x3<f32>,
  uWorldTransformMatrix: mat3x3<f32>,
  uWorldColorAlpha: vec4<f32>,
  uResolution: vec2<f32>,
}
@group(0) @binding(0) var<uniform> globalUniforms: GlobalUniforms;

struct Corner {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) frame: vec4f,
  @location(2) color: vec4f,
  // The slots of the texture and its normal map, and what else the shader needs to know.
  @location(3) @interpolate(flat) more: vec2u,
}

@vertex
fn ${VERTEX_ENTRY}(
  @location(0) aPosition: vec2f,
  @location(1) aUV: vec2f,
  @location(2) aFrame: vec4f,
  @location(3) aColor: vec4f,
  @location(4) aTextureId: vec2u,
) -> Corner {
  let position = globalUniforms.uProjectionMatrix * globalUniforms.uWorldTransformMatrix * vec3f(aPosition, 1.0);
  let color = vec4f(aColor.rgb * aColor.a, aColor.a) * globalUniforms.uWorldColorAlpha;
  return Corner(vec4f(position.xy, 0.0, 1.0), aUV, aFrame, color, aTextureId);
}

// Red and green say -1 to 1 with the bytes 1 to 255, so that 128 is exactly 0.
fn direction(color: vec2f) -> vec2f {
  return clamp((color * 255.0 - 128.0) / 127.0, vec2f(-1.0), vec2f(1.0));
}
`;

const slots = Array.from({ length: SURFACE_SLOTS }, (_, slot) => slot);

/** Reads the texture in a slot. */
export const READ = `${slots.map((slot) => `@group(1) @binding(${2 * slot}) var texture${slot}: texture_2d<f32>;
@group(1) @binding(${2 * slot + 1}) var sampler${slot}: sampler;`).join('\n')}

fn read(slot: u32, uv: vec2f) -> vec4f {
  var color: vec4f;
  switch slot {
${slots.map((slot) => `    ${slot === SURFACE_SLOTS - 1 ? 'default' : `case ${slot}u`}: { color = textureSampleLevel(texture${slot}, sampler${slot}, uv, 0.0); }`).join('\n')}
  }
  return color;
}

`;

export const LIGHTING = {
  surface: `${HEAD}
${READ}@fragment
fn ${FRAGMENT_ENTRY}(corner: Corner) -> @location(0) vec4f {
  let uv = clamp(corner.uv, corner.frame.xy, corner.frame.zw);
  let slot = corner.more.x & 255u;
  let map = corner.more.x >> 8u;
  let color = read(slot, uv);
  if (map == ${SURFACE}u) { return color * corner.color.a; }
  let alpha = color.a * corner.color.a;
  if (map == ${NO_MAP}u) { return vec4f(0.0, 0.0, 0.0, alpha); }

  let texel = read(map, uv);
  let straight = texel.rgb / max(texel.a, 0.00001);
  // Green is up, and y goes down.
  let toRight = direction(straight.rg) * vec2f(1.0, -1.0);
  let toViewer = max(direction(straight.bb).x, 0.0);
  let own = toRight / max(length(vec3f(toRight, toViewer)), 0.00001);
  // Turned as the picture is: its x axis, and its y axis, which a mirrored picture has on the other side.
  let turn = f32(corner.more.y >> 1u) * ${(2 * Math.PI / TURN_STEPS).toFixed(12)};
  let x = vec2f(cos(turn), sin(turn));
  let side = 1.0 - 2.0 * f32(corner.more.y & 1u);
  let facing = x * own.x + vec2f(-x.y, x.x) * side * own.y;
  return vec4f((facing * 127.0 + 128.0) / 255.0 * texel.a, texel.a, 1.0) * alpha;
}
`,

  glow: `${HEAD}
@group(1) @binding(0) var glow: texture_2d<f32>;
@group(1) @binding(1) var glowSampler: sampler;
@group(1) @binding(2) var surfaces: texture_2d<f32>;

@fragment
fn ${FRAGMENT_ENTRY}(corner: Corner) -> @location(0) vec4f {
  let light = textureSampleLevel(glow, glowSampler, clamp(corner.uv, corner.frame.xy, corner.frame.zw), 0.0) * corner.color;
  let surface = textureLoad(surfaces, vec2i(corner.position.xy), 0);
  let mapped = surface.b;
  if (mapped == 0.0 || corner.more.y == 0u) { return light; }

  let facing = direction(surface.rg / mapped);
  let normal = vec3f(facing, sqrt(max(1.0 - dot(facing, facing), 0.0)));
  // Between 0 and 1 for a distance from nothing to infinite, and so the rest is made smaller too.
  let near = f32(corner.more.y - 1u) / ${(FARTHEST - 1).toFixed(1)};
  let toLight = vec3f((1.0 - 2.0 * corner.uv) * (1.0 - near), near);
  let bright = max(dot(normal, toLight) / max(length(toLight), 0.00001), 0.0);
  return light * mix(1.0, bright, mapped);
}
`,
} as const;

export type LightingName = keyof typeof LIGHTING;

/** The uniforms are the ones that PixiJS sets for every shader. */
export const GL_VERTEX = `#version 300 es
in vec2 aPosition;
in vec2 aUV;
in vec4 aFrame;
in vec4 aColor;
in vec2 aTextureId;
out vec2 _vs2fs_location0;
flat out vec4 _vs2fs_location1;
out vec4 _vs2fs_location2;
flat out uvec2 _vs2fs_location3;
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform vec4 uWorldColorAlpha;
void main() {
  vec3 position = uProjectionMatrix * uWorldTransformMatrix * vec3(aPosition, 1.0);
  gl_Position = vec4(position.xy, 0.0, 1.0);
  _vs2fs_location0 = aUV;
  _vs2fs_location1 = aFrame;
  _vs2fs_location2 = vec4(aColor.rgb * aColor.a, aColor.a) * uWorldColorAlpha;
  _vs2fs_location3 = uvec2(aTextureId);
}
`;
