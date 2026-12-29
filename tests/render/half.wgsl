struct Settings { strength: f32, tint: vec3f }
@group(1) @binding(0) var<uniform> settings: Settings;
@group(1) @binding(1) var ramp: texture_2d<f32>;
@group(1) @binding(2) var rampSampler: sampler;

fn apply(color: vec4f, uv: vec2f) -> vec4f {
  let lightest = textureSampleLevel(ramp, rampSampler, vec2f(1.0, 0.5), 0.0).r;
  return vec4f((color.rgb + settings.tint) * settings.strength * lightest / 0.972549, color.a);
}
