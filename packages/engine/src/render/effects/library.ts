/**
 * The engine's own effects, as `apply` functions for `module.ts`. Colors are premultiplied.
 *
 * After a change, run `npm run shaders`, which makes the GLSL in `library.glsl.ts` for WebGL2.
 */

/** A second texture with the same area. */
const OTHER = `
@group(0) @binding(3) var triangle_other: texture_2d<f32>;
@group(0) @binding(4) var triangle_other_sampler: sampler;
fn other(uv: vec2f) -> vec4f {
  return textureSampleLevel(triangle_other, triangle_other_sampler, triangle_place(uv), 0.0);
}
`;

const settings = (fields: string): string => `
struct Settings { ${fields} }
@group(1) @binding(0) var<uniform> settings: Settings;
`;

const OVER = `
fn over(top: vec4f, below: vec4f) -> vec4f {
  return top + below * (1.0 - top.a);
}
`;

const NOISE = `
fn hash(cell: vec2f) -> f32 {
  var p = fract(vec3f(cell.xyx) * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
fn noise(at: vec2f) -> f32 {
  let cell = floor(at);
  let part = fract(at);
  let mixed = part * part * (3.0 - 2.0 * part);
  let top = mix(hash(cell), hash(cell + vec2f(1.0, 0.0)), mixed.x);
  let bottom = mix(hash(cell + vec2f(0.0, 1.0)), hash(cell + vec2f(1.0, 1.0)), mixed.x);
  return mix(top, bottom, mixed.y);
}
`;

export const LIBRARY = {
  /** Half of a blur, in one direction. `reach` is in pixels. */
  blur: `${settings('reach: vec2f')}
fn apply(color: vec4f, uv: vec2f) -> vec4f {
  let reach = settings.reach / triangle_pass.whole;
  var sum = color;
  var total = 1.0;
  for (var i = 1; i <= 16; i++) {
    let part = f32(i) / 16.0;
    let weight = exp(-4.5 * part * part);
    sum += (triangle_read(uv + reach * part) + triangle_read(uv - reach * part)) * weight;
    total += 2.0 * weight;
  }
  return sum / total;
}`,

  /** `other` is the blurred picture. */
  glow: `${settings('color: vec3f, strength: f32')}${OTHER}${OVER}
fn apply(color: vec4f, uv: vec2f) -> vec4f {
  let light = clamp(other(uv).a * settings.strength * 2.0, 0.0, 1.0);
  return over(color, vec4f(settings.color * light, light));
}`,

  outline: `${settings('color: vec3f, width: f32')}${OVER}
fn apply(color: vec4f, uv: vec2f) -> vec4f {
  let reach = settings.width / triangle_pass.whole;
  var most = 0.0;
  for (var ring = 1; ring <= 3; ring++) {
    for (var i = 0; i < 16; i++) {
      let angle = f32(i) * 0.39269908;
      let offset = vec2f(cos(angle), sin(angle)) * reach * f32(ring) / 3.0;
      most = max(most, triangle_read(uv + offset).a);
    }
  }
  return over(color, vec4f(settings.color, 1.0) * most);
}`,

  /** `offset` is in pixels. */
  dropShadow: `${settings('color: vec3f, alpha: f32, offset: vec2f')}${OVER}
fn apply(color: vec4f, uv: vec2f) -> vec4f {
  let shade = triangle_read(uv - settings.offset / triangle_pass.whole).a * settings.alpha;
  return over(color, vec4f(settings.color, 1.0) * shade);
}`,

  color: `${settings('brightness: f32, contrast: f32, saturation: f32, hue: f32')}
fn apply(color: vec4f, uv: vec2f) -> vec4f {
  var c = triangle_straight(color).rgb;
  let axis = vec3f(0.57735027);
  let turn = cos(settings.hue);
  c = c * turn + cross(axis, c) * sin(settings.hue) + axis * dot(axis, c) * (1.0 - turn);
  c = mix(vec3f(dot(c, vec3f(0.2126, 0.7152, 0.0722))), c, settings.saturation);
  c = (c - 0.5) * settings.contrast + 0.5;
  c = clamp(c * settings.brightness, vec3f(0.0), vec3f(1.0));
  return vec4f(c * color.a, color.a);
}`,

  flash: `${settings('color: vec3f, amount: f32')}
fn apply(color: vec4f, uv: vec2f) -> vec4f {
  return vec4f(mix(color.rgb, settings.color * color.a, settings.amount), color.a);
}`,

  dissolve: `${settings('edgeColor: vec3f, amount: f32')}${NOISE}
fn apply(color: vec4f, uv: vec2f) -> vec4f {
  let at = uv * pictureSize();
  let grain = 0.65 * noise(at * 5.0) + 0.35 * noise(at * 13.0);
  let gone = settings.amount * 1.1;
  if (grain < gone - 0.1) { return vec4f(0.0); }
  if (grain < gone) { return vec4f(settings.edgeColor, 1.0) * color.a; }
  return color;
}`,

  /** Only what is brighter than the threshold. */
  bright: `${settings('threshold: f32')}
fn apply(color: vec4f, uv: vec2f) -> vec4f {
  let most = max(max(color.r, color.g), color.b);
  return color * max(most - settings.threshold, 0.0) / max(most, 0.0001);
}`,

  /** Adds `other`. */
  add: `${settings('strength: f32')}${OTHER}
fn apply(color: vec4f, uv: vec2f) -> vec4f {
  return clamp(color + other(uv) * settings.strength, vec4f(0.0), vec4f(1.0));
}`,

  /** `size` is in pixels. */
  pixelate: `${settings('size: f32')}
fn apply(color: vec4f, uv: vec2f) -> vec4f {
  let size = max(settings.size, 1.0);
  let middle = triangle_pass.whole / 2.0;
  let at = (floor((uv * triangle_pass.whole - middle) / size) + 0.5) * size + middle;
  return triangle_read(at / triangle_pass.whole);
}`,

  wave: `${settings('amount: f32')}
fn apply(color: vec4f, uv: vec2f) -> vec4f {
  let size = pictureSize();
  let at = uv * size;
  let time = triangle_pass.time;
  let offset = vec2f(sin(at.y * 4.0 + time * 3.0), 0.5 * cos(at.x * 3.0 + time * 2.5));
  return triangle_read((at + offset * settings.amount * 0.1) / size);
}`,

  sway: `${settings('amount: f32')}
fn apply(color: vec4f, uv: vec2f) -> vec4f {
  let height = clamp(1.0 - uv.y, 0.0, 1.0);
  let size = pictureSize();
  let time = triangle_pass.time;
  let bend = (sin(time * 1.7) + 0.4 * sin(time * 3.9)) * settings.amount * 0.15 * size.y * height * height;
  return triangle_read(uv - vec2f(bend / size.x, 0.0));
}`,

  vignette: `${settings('amount: f32')}
fn apply(color: vec4f, uv: vec2f) -> vec4f {
  let shade = 1.0 - settings.amount * smoothstep(0.3, 0.8, length(uv - 0.5));
  return vec4f(color.rgb * shade, color.a);
}`,

  scanlines: `${settings('amount: f32')}
fn apply(color: vec4f, uv: vec2f) -> vec4f {
  let height = triangle_pass.whole.y;
  let line = max(height / 240.0, 2.0);
  let shade = 1.0 - settings.amount * step(0.5, fract(uv.y * height / line));
  return vec4f(color.rgb * shade, color.a);
}`,

  chromaticAberration: `${settings('amount: f32')}
fn apply(color: vec4f, uv: vec2f) -> vec4f {
  let offset = (uv - 0.5) * settings.amount * 0.03;
  let red = triangle_read(uv + offset);
  let blue = triangle_read(uv - offset);
  return vec4f(red.r, color.g, blue.b, max(color.a, max(red.a, blue.a)));
}`,

  /** Covers the dark parts of the mask first and the light ones last. */
  curtain: `${settings('color: vec3f, amount: f32')}
@group(1) @binding(1) var mask: texture_2d<f32>;
@group(1) @binding(2) var mask_sampler: sampler;
fn apply(color: vec4f, uv: vec2f) -> vec4f {
  let when = triangle_straight(textureSampleLevel(mask, mask_sampler, uv, 0.0)).r;
  let line = settings.amount * 1.05;
  let covered = 1.0 - smoothstep(line - 0.05, line, when);
  return mix(color, vec4f(settings.color, 1.0), covered);
}`,

  /** Makes a picture of `size` pixels as small as the area. Each pixel is the average of what it covers there. */
  shrink: `${settings('size: vec2f')}
fn apply(color: vec4f, uv: vec2f) -> vec4f {
  let covered = settings.size / triangle_pass.area;
  let start = floor(uv * triangle_pass.area) * covered;
  let end = min(start + covered, settings.size);
  var sum = vec4f(0.0);
  var total = 0.0;
  for (var y = floor(start.y); y < end.y; y += 1.0) {
    let high = min(y + 1.0, end.y) - max(y, start.y);
    for (var x = floor(start.x); x < end.x; x += 1.0) {
      let part = high * (min(x + 1.0, end.x) - max(x, start.x));
      sum += textureLoad(triangle_texture, vec2i(vec2f(x, y)), 0) * part;
      total += part;
    }
  }
  return sum / total;
}`,

  /** Leaves what is behind `other`. */
  mask: `${OTHER}
fn apply(color: vec4f, uv: vec2f) -> vec4f {
  return color * other(uv).a;
}`,

  /** Multiplies with the light of `other`. */
  light: `${OTHER}
fn apply(color: vec4f, uv: vec2f) -> vec4f {
  return vec4f(color.rgb * other(uv).rgb, color.a);
}`,

  /** Puts `other` over the picture, dark on dark and light on light. */
  overlay: `${OTHER}
fn apply(color: vec4f, uv: vec2f) -> vec4f {
  let top = other(uv);
  let below = triangle_straight(color).rgb;
  let above = triangle_straight(top).rgb;
  let mixed = select(1.0 - 2.0 * (1.0 - below) * (1.0 - above), 2.0 * below * above, below < vec3f(0.5));
  let both = top.a * color.a;
  let rgb = top.rgb * (1.0 - color.a) + color.rgb * (1.0 - top.a) + mixed * both;
  return vec4f(rgb, top.a + color.a - both);
}`,
} as const;

export type LibraryName = keyof typeof LIBRARY;
