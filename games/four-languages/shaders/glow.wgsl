struct Settings {
  strength: f32, // = 0.8 [0, 1]
  time: f32,
}
@group(1) @binding(0) var<uniform> settings: Settings;

// Brighter in the middle, in waves. `time` counts the seconds by itself.
fn apply(color: vec4f, uv: vec2f) -> vec4f {
  let far = distance(uv, vec2f(0.5));
  let wave = 0.5 + 0.5 * sin(far * 24.0 - settings.time * 4.0);
  return vec4f(color.rgb * (1.0 + settings.strength * wave * (1.0 - 2.0 * far)), color.a);
}
