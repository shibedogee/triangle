#version 300 es
precision highp float;
precision highp int;
struct TrianglePass {
    vec2 place;
    vec2 area;
    vec2 whole;
    vec2 texel;
    float meter;
    float time;
};
struct Settings {
    float strength;
    vec3 tint;
};
struct TriangleCorner {
    vec4 position;
    vec2 corner;
};
layout(std140) uniform TrianglePass_block_0Fragment { TrianglePass _group_0_binding_0_fs; };
uniform highp sampler2D _group_0_binding_1_fs;
layout(std140) uniform Settings_block_1Fragment { Settings _group_1_binding_0_fs; };
uniform highp sampler2D _group_1_binding_1_fs;
smooth in vec2 _vs2fs_location0;
layout(location = 0) out vec4 _fs2p_location0;
vec2 triangle_place(vec2 uv) {
    vec2 _e3 = _group_0_binding_0_fs.whole;
    vec2 _e7 = _group_0_binding_0_fs.place;
    vec2 _e13 = _group_0_binding_0_fs.area;
    vec2 pixel = clamp(((uv * _e3) - _e7), vec2(0.5), (_e13 - vec2(0.5)));
    vec2 _e20 = _group_0_binding_0_fs.texel;
    return (pixel * _e20);
}
vec4 triangle_read(vec2 uv_1) {
    vec2 _e3 = triangle_place(uv_1);
    vec4 _e5 = textureLod(_group_0_binding_1_fs, vec2(_e3), 0.0);
    return _e5;
}
vec4 triangle_straight(vec4 color) {
    return vec4((color.xyz / vec3(max(color.w, 1e-5))), color.w);
}
vec4 picture(vec2 uv_2) {
    vec4 _e1 = triangle_read(uv_2);
    vec4 _e2 = triangle_straight(_e1);
    return _e2;
}
vec2 pictureSize() {
    vec2 _e2 = _group_0_binding_0_fs.whole;
    float _e5 = _group_0_binding_0_fs.meter;
    return (_e2 / vec2(_e5));
}
vec4 apply(vec4 color_1, vec2 uv_3) {
    vec4 _e8 = textureLod(_group_1_binding_1_fs, vec2(vec2(1.0, 0.5)), 0.0);
    float lightest = _e8.x;
    vec3 _e13 = _group_1_binding_0_fs.tint;
    float _e17 = _group_1_binding_0_fs.strength;
    return vec4(((((color_1.xyz + _e13) * _e17) * lightest) / vec3(0.972549)), color_1.w);
}
void main() {
    vec2 corner = _vs2fs_location0;
    vec2 _e3 = _group_0_binding_0_fs.area;
    vec2 _e7 = _group_0_binding_0_fs.place;
    vec2 _e11 = _group_0_binding_0_fs.whole;
    vec2 uv_4 = (((corner * _e3) + _e7) / _e11);
    vec4 _e13 = picture(uv_4);
    vec4 _e14 = apply(_e13, uv_4);
    float alpha = clamp(_e14.w, 0.0, 1.0);
    _fs2p_location0 = vec4((clamp(_e14.xyz, vec3(0.0), vec3(1.0)) * alpha), alpha);
    return;
}
