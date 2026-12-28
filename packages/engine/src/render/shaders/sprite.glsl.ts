/** The same shader as `sprite.wgsl.ts`, line by line. Change both together. */
export const SPRITE_VERTEX_GLSL = /* glsl */ `#version 300 es
layout(location = 0) in vec4 edges;
layout(location = 1) in vec2 corner;
layout(location = 2) in vec4 frame;
layout(location = 3) in vec4 tint;
layout(location = 4) in float alpha;

out vec2 texel;
flat out vec4 texelBounds;
flat out vec4 color;

void main() {
  vec2 unit = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  vec2 position = corner + unit.x * edges.xy + unit.y * edges.zw;
  gl_Position = vec4(position, 0.0, 1.0);
  texel = mix(frame.xy, frame.zw, unit);
  // Half a texel inside the frame, so that filtering never reaches a neighbouring frame.
  texelBounds = vec4(
    min(frame.xy, frame.zw) + 0.5,
    max(frame.xy, frame.zw) - 0.5
  );
  color = vec4(tint.rgb * alpha, alpha);
}
`;

export const SPRITE_FRAGMENT_GLSL = /* glsl */ `#version 300 es
precision highp float;

uniform highp sampler2D image;

in vec2 texel;
flat in vec4 texelBounds;
flat in vec4 color;

out vec4 result;

void main() {
  vec2 inside = clamp(texel, texelBounds.xy, texelBounds.zw);
  // Texture and color are both premultiplied.
  result = texture(image, inside / vec2(textureSize(image, 0))) * color;
}
`;
