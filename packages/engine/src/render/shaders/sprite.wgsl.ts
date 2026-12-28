/** The same shader as `sprite.glsl.ts`, line by line. Change both together. */
export const SPRITE_WGSL = /* wgsl */ `
struct Instance {
  @location(0) edges: vec4f,
  @location(1) corner: vec2f,
  @location(2) frame: vec4f,
  @location(3) tint: vec4f,
  @location(4) alpha: f32,
}

struct Varyings {
  @builtin(position) position: vec4f,
  @location(0) texel: vec2f,
  @location(1) @interpolate(flat) texelBounds: vec4f,
  @location(2) @interpolate(flat) color: vec4f,
}

@group(0) @binding(0) var image: texture_2d<f32>;
@group(0) @binding(1) var imageSampler: sampler;

@vertex
fn vertexMain(@builtin(vertex_index) vertex: u32, instance: Instance) -> Varyings {
  let unit = vec2f(f32(vertex & 1u), f32(vertex >> 1u));
  let position = instance.corner + unit.x * instance.edges.xy + unit.y * instance.edges.zw;
  var out: Varyings;
  out.position = vec4f(position, 0.0, 1.0);
  out.texel = mix(instance.frame.xy, instance.frame.zw, unit);
  // Half a texel inside the frame, so that filtering never reaches a neighbouring frame.
  out.texelBounds = vec4f(
    min(instance.frame.xy, instance.frame.zw) + 0.5,
    max(instance.frame.xy, instance.frame.zw) - 0.5,
  );
  out.color = vec4f(instance.tint.rgb * instance.alpha, instance.alpha);
  return out;
}

@fragment
fn fragmentMain(in: Varyings) -> @location(0) vec4f {
  let inside = clamp(in.texel, in.texelBounds.xy, in.texelBounds.zw);
  // Texture and color are both premultiplied.
  return textureSample(image, imageSampler, inside / vec2f(textureDimensions(image))) * in.color;
}
`;
