// The same picture on WebGL2 and, after naga has translated it, on WebGPU.
precision mediump float;
#define HALF 0.5
uniform float strength; // = 1 [0, 1]
uniform highp vec3 tint; // = #FFFFFF
uniform sampler2D ramp;

const int COUNT = 3;

void turn(inout vec2 place, float angle) {
  place = mat2(cos(angle), sin(angle), -sin(angle), cos(angle)) * (place - HALF) + HALF;
}

vec4 apply(vec4 color, vec2 uv) {
  // Its first row of pixels, counted on the screen, from the top.
  if (uv.y * pictureSize().y < 0.0625) return vec4(1.0, 0.0, 0.0, 1.0);
  vec4 sum = vec4(0.0);
  for (int i = 0; i < COUNT; i++) {
    vec2 place = uv;
    turn(place, float(i) * 0.4);
    sum += picture(place) / float(COUNT);
  }
  if (uv.x < HALF) {
    sum.rgb = 1.0 - sum.rgb;
    sum.g *= texture(ramp, vec2(uv.y, HALF)).r;
  }
  sum.b += mod(gl_FragCoord.y, 2.0) * 0.1;
  return vec4(mix(color.rgb, sum.rgb * tint, strength), color.a);
}
