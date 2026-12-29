// Made by `npm run shaders` from module.ts. Don't change it by hand.
export const PARTICLES_GLSL = {
  vertex: `#version 300 es
precision highp float;
precision highp int;
struct Field {
    vec4 right;
    vec4 up;
    vec4 tint;
    vec2 acceleration;
    vec2 middle;
    float time;
    float sizes;
    float colors;
    float alphas;
    vec4 looks[16];
    vec4 size[4];
};
struct Corner {
    vec4 position;
    vec2 uv;
    vec4 color;
};
layout(std140) uniform Field_block_0Vertex { Field _group_0_binding_0_vs; };
layout(location = 0) in vec2 _p2vs_location0;
layout(location = 1) in vec4 _p2vs_location1;
layout(location = 2) in vec4 _p2vs_location2;
smooth out vec2 _vs2fs_location0;
smooth out vec4 _vs2fs_location1;
float between(float part, float values) {
    return (part * max((values - 1.0), 0.0));
}
float sizeAt(int index) {
    float _e9 = _group_0_binding_0_vs.size[(index / 4)][(index - 4 * (index / 4))];
    return _e9;
}
void main() {
    vec2 aCorner = _p2vs_location0;
    vec4 aStart = _p2vs_location1;
    vec4 aLife = _p2vs_location2;
    vec2 middle = vec2(0.0);
    bool local = false;
    float _e5 = _group_0_binding_0_vs.time;
    float age = max((_e5 - aLife.z), 0.0);
    if ((age >= aLife.w)) {
        Corner _tmp_return = Corner(vec4(2.0, 2.0, 0.0, 1.0), vec2(0.0), vec4(0.0));
        gl_Position = _tmp_return.position;
        _vs2fs_location0 = _tmp_return.uv;
        _vs2fs_location1 = _tmp_return.color;
        return;
    }
    float part_1 = (age / aLife.w);
    float _e27 = _group_0_binding_0_vs.sizes;
    float _e28 = between(part_1, _e27);
    float _e30 = sizeAt(int(_e28));
    float _e35 = sizeAt(min((int(_e28) + 1), 15));
    float size = mix(_e30, _e35, fract(_e28));
    float _e40 = _group_0_binding_0_vs.colors;
    float _e41 = between(part_1, _e40);
    vec4 _e46 = _group_0_binding_0_vs.looks[int(_e41)];
    vec4 _e55 = _group_0_binding_0_vs.looks[min((int(_e41) + 1), 15)];
    vec3 rgb = mix(_e46.xyz, _e55.xyz, fract(_e41));
    float _e61 = _group_0_binding_0_vs.alphas;
    float _e62 = between(part_1, _e61);
    float _e68 = _group_0_binding_0_vs.looks[int(_e62)].w;
    float _e77 = _group_0_binding_0_vs.looks[min((int(_e62) + 1), 15)].w;
    float alpha = mix(_e68, _e77, fract(_e62));
    float turn = (aLife.x + (aLife.y * age));
    vec2 _e91 = _group_0_binding_0_vs.middle;
    vec2 corner_1 = ((((2.0 * aCorner) - vec2(1.0)) * _e91) * size);
    vec2 turned = vec2(((corner_1.x * cos(turn)) - (corner_1.y * sin(turn))), ((corner_1.x * sin(turn)) + (corner_1.y * cos(turn))));
    vec2 _e113 = _group_0_binding_0_vs.acceleration;
    middle = (aStart.xy + ((aStart.zw + ((_e113 * age) * 0.5)) * age));
    float grid = _group_0_binding_0_vs.right.w;
    if ((grid > 0.0)) {
        local = (turn == 0.0);
    } else {
        local = false;
    }
    bool _e132 = local;
    if (_e132) {
        vec2 _e135 = _group_0_binding_0_vs.middle;
        vec2 half_ = (_e135 * size);
        vec2 _e137 = middle;
        middle = ((floor((((_e137 - half_) / vec2(grid)) + vec2(0.501))) * grid) + half_);
    }
    vec2 _e147 = middle;
    vec3 place = vec3((_e147 + turned), 1.0);
    vec4 _e169 = _group_0_binding_0_vs.tint;
    vec4 color = ((vec4(floor((rgb + vec3(0.5))), floor(((clamp(alpha, 0.0, 1.0) * 255.0) + 0.5))) / vec4(255.0)) * _e169);
    vec4 _e173 = _group_0_binding_0_vs.right;
    vec4 _e178 = _group_0_binding_0_vs.up;
    vec4 position = vec4(dot(_e173.xyz, place), dot(_e178.xyz, place), 0.0, 1.0);
    Corner _tmp_return = Corner(position, aCorner, vec4((color.xyz * color.w), color.w));
    gl_Position = _tmp_return.position;
    _vs2fs_location0 = _tmp_return.uv;
    _vs2fs_location1 = _tmp_return.color;
    return;
}
`,
  fragment: `#version 300 es
precision highp float;
precision highp int;
struct Field {
    vec4 right;
    vec4 up;
    vec4 tint;
    vec2 acceleration;
    vec2 middle;
    float time;
    float sizes;
    float colors;
    float alphas;
    vec4 looks[16];
    vec4 size[4];
};
struct Corner {
    vec4 position;
    vec2 uv;
    vec4 color;
};
uniform highp sampler2D _group_0_binding_1_fs;
smooth in vec2 _vs2fs_location0;
smooth in vec4 _vs2fs_location1;
layout(location = 0) out vec4 _fs2p_location0;
float between(float part, float values) {
    return (part * max((values - 1.0), 0.0));
}
void main() {
    Corner corner = Corner(gl_FragCoord, _vs2fs_location0, _vs2fs_location1);
    vec4 _e5 = textureLod(_group_0_binding_1_fs, vec2(corner.uv), 0.0);
    _fs2p_location0 = (_e5 * corner.color);
    return;
}
`,
} as const;
