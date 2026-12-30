// Made by `npm run shaders` from library.ts. Don't change it by hand.
import type { LibraryName } from './library.ts';

export const LIBRARY_GLSL: Readonly<Record<LibraryName, string>> = {
  blur: `#version 300 es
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
    vec2 reach;
};
struct TriangleCorner {
    vec4 position;
    vec2 corner;
};
layout(std140) uniform TrianglePass_block_0Fragment { TrianglePass _group_0_binding_0_fs; };
uniform highp sampler2D _group_0_binding_1_fs;
layout(std140) uniform Settings_block_1Fragment { Settings _group_1_binding_0_fs; };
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
    vec4 sum = vec4(0.0);
    float total = 1.0;
    int i = 1;
    vec2 _e4 = _group_1_binding_0_fs.reach;
    vec2 _e7 = _group_0_binding_0_fs.whole;
    vec2 reach = (_e4 / _e7);
    sum = color_1;
    bool loop_init = true;
    while(true) {
        if (!loop_init) {
            int _e40 = i;
            i = (_e40 + 1);
        }
        loop_init = false;
        int _e14 = i;
        if ((_e14 <= 16)) {
        } else {
            break;
        }
        {
            int _e17 = i;
            float part = (float(_e17) / 16.0);
            float weight = exp(((-4.5 * part) * part));
            vec4 _e25 = sum;
            vec4 _e28 = triangle_read((uv_3 + (reach * part)));
            vec4 _e31 = triangle_read((uv_3 - (reach * part)));
            sum = (_e25 + ((_e28 + _e31) * weight));
            float _e35 = total;
            total = (_e35 + (2.0 * weight));
        }
    }
    vec4 _e42 = sum;
    float _e43 = total;
    return (_e42 / vec4(_e43));
}
void main() {
    vec2 corner = _vs2fs_location0;
    vec2 _e3 = _group_0_binding_0_fs.area;
    vec2 _e7 = _group_0_binding_0_fs.place;
    vec2 _e11 = _group_0_binding_0_fs.whole;
    vec2 uv_4 = (((corner * _e3) + _e7) / _e11);
    vec4 _e13 = triangle_read(uv_4);
    vec4 _e14 = apply(_e13, uv_4);
    _fs2p_location0 = _e14;
    return;
}
`,
  glow: `#version 300 es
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
    vec3 color;
    float strength;
};
struct TriangleCorner {
    vec4 position;
    vec2 corner;
};
layout(std140) uniform TrianglePass_block_0Fragment { TrianglePass _group_0_binding_0_fs; };
uniform highp sampler2D _group_0_binding_1_fs;
layout(std140) uniform Settings_block_1Fragment { Settings _group_1_binding_0_fs; };
uniform highp sampler2D _group_0_binding_3_fs;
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
vec4 other(vec2 uv_3) {
    vec2 _e3 = triangle_place(uv_3);
    vec4 _e5 = textureLod(_group_0_binding_3_fs, vec2(_e3), 0.0);
    return _e5;
}
vec4 over(vec4 top, vec4 below) {
    return (top + (below * (1.0 - top.w)));
}
vec4 apply(vec4 color_1, vec2 uv_4) {
    vec4 _e2 = other(uv_4);
    float _e6 = _group_1_binding_0_fs.strength;
    float light = clamp(((_e2.w * _e6) * 2.0), 0.0, 1.0);
    vec3 _e15 = _group_1_binding_0_fs.color;
    vec4 _e18 = over(color_1, vec4((_e15 * light), light));
    return _e18;
}
void main() {
    vec2 corner = _vs2fs_location0;
    vec2 _e3 = _group_0_binding_0_fs.area;
    vec2 _e7 = _group_0_binding_0_fs.place;
    vec2 _e11 = _group_0_binding_0_fs.whole;
    vec2 uv_5 = (((corner * _e3) + _e7) / _e11);
    vec4 _e13 = triangle_read(uv_5);
    vec4 _e14 = apply(_e13, uv_5);
    _fs2p_location0 = _e14;
    return;
}
`,
  outline: `#version 300 es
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
    vec3 color;
    float width;
};
struct TriangleCorner {
    vec4 position;
    vec2 corner;
};
layout(std140) uniform TrianglePass_block_0Fragment { TrianglePass _group_0_binding_0_fs; };
uniform highp sampler2D _group_0_binding_1_fs;
layout(std140) uniform Settings_block_1Fragment { Settings _group_1_binding_0_fs; };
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
vec4 over(vec4 top, vec4 below) {
    return (top + (below * (1.0 - top.w)));
}
vec4 apply(vec4 color_1, vec2 uv_3) {
    float most = 0.0;
    int ring = 1;
    int i = 0;
    float _e4 = _group_1_binding_0_fs.width;
    vec2 _e7 = _group_0_binding_0_fs.whole;
    vec2 reach = (vec2(_e4) / _e7);
    bool loop_init = true;
    while(true) {
        if (!loop_init) {
            int _e45 = ring;
            ring = (_e45 + 1);
        }
        loop_init = false;
        int _e14 = ring;
        if ((_e14 <= 3)) {
        } else {
            break;
        }
        {
            i = 0;
            bool loop_init_1 = true;
            while(true) {
                if (!loop_init_1) {
                    int _e42 = i;
                    i = (_e42 + 1);
                }
                loop_init_1 = false;
                int _e19 = i;
                if ((_e19 < 16)) {
                } else {
                    break;
                }
                {
                    int _e22 = i;
                    float angle = (float(_e22) * 0.3926991);
                    int _e30 = ring;
                    vec2 offset = (((vec2(cos(angle), sin(angle)) * reach) * float(_e30)) / vec2(3.0));
                    float _e36 = most;
                    vec4 _e38 = triangle_read((uv_3 + offset));
                    most = max(_e36, _e38.w);
                }
            }
        }
    }
    vec3 _e49 = _group_1_binding_0_fs.color;
    float _e52 = most;
    vec4 _e54 = over(color_1, (vec4(_e49, 1.0) * _e52));
    return _e54;
}
void main() {
    vec2 corner = _vs2fs_location0;
    vec2 _e3 = _group_0_binding_0_fs.area;
    vec2 _e7 = _group_0_binding_0_fs.place;
    vec2 _e11 = _group_0_binding_0_fs.whole;
    vec2 uv_4 = (((corner * _e3) + _e7) / _e11);
    vec4 _e13 = triangle_read(uv_4);
    vec4 _e14 = apply(_e13, uv_4);
    _fs2p_location0 = _e14;
    return;
}
`,
  dropShadow: `#version 300 es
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
    vec3 color;
    float alpha;
    vec2 offset;
};
struct TriangleCorner {
    vec4 position;
    vec2 corner;
};
layout(std140) uniform TrianglePass_block_0Fragment { TrianglePass _group_0_binding_0_fs; };
uniform highp sampler2D _group_0_binding_1_fs;
layout(std140) uniform Settings_block_1Fragment { Settings _group_1_binding_0_fs; };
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
vec4 over(vec4 top, vec4 below) {
    return (top + (below * (1.0 - top.w)));
}
vec4 apply(vec4 color_1, vec2 uv_3) {
    vec2 _e4 = _group_1_binding_0_fs.offset;
    vec2 _e7 = _group_0_binding_0_fs.whole;
    vec4 _e10 = triangle_read((uv_3 - (_e4 / _e7)));
    float _e14 = _group_1_binding_0_fs.alpha;
    float shade = (_e10.w * _e14);
    vec3 _e18 = _group_1_binding_0_fs.color;
    vec4 _e22 = over(color_1, (vec4(_e18, 1.0) * shade));
    return _e22;
}
void main() {
    vec2 corner = _vs2fs_location0;
    vec2 _e3 = _group_0_binding_0_fs.area;
    vec2 _e7 = _group_0_binding_0_fs.place;
    vec2 _e11 = _group_0_binding_0_fs.whole;
    vec2 uv_4 = (((corner * _e3) + _e7) / _e11);
    vec4 _e13 = triangle_read(uv_4);
    vec4 _e14 = apply(_e13, uv_4);
    _fs2p_location0 = _e14;
    return;
}
`,
  color: `#version 300 es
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
    float brightness;
    float contrast;
    float saturation;
    float hue;
};
struct TriangleCorner {
    vec4 position;
    vec2 corner;
};
layout(std140) uniform TrianglePass_block_0Fragment { TrianglePass _group_0_binding_0_fs; };
uniform highp sampler2D _group_0_binding_1_fs;
layout(std140) uniform Settings_block_1Fragment { Settings _group_1_binding_0_fs; };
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
    vec3 c = vec3(0.0);
    vec4 _e2 = triangle_straight(color_1);
    c = _e2.xyz;
    vec3 axis = vec3(0.57735026);
    float _e9 = _group_1_binding_0_fs.hue;
    float turn = cos(_e9);
    vec3 _e11 = c;
    vec3 _e13 = c;
    float _e17 = _group_1_binding_0_fs.hue;
    vec3 _e21 = c;
    c = (((_e11 * turn) + (cross(axis, _e13) * sin(_e17))) + ((axis * dot(axis, _e21)) * (1.0 - turn)));
    vec3 _e28 = c;
    vec3 _e35 = c;
    float _e38 = _group_1_binding_0_fs.saturation;
    c = mix(vec3(dot(_e28, vec3(0.2126, 0.7152, 0.0722))), _e35, _e38);
    vec3 _e40 = c;
    float _e46 = _group_1_binding_0_fs.contrast;
    c = (((_e40 - vec3(0.5)) * _e46) + vec3(0.5));
    vec3 _e51 = c;
    float _e54 = _group_1_binding_0_fs.brightness;
    c = clamp((_e51 * _e54), vec3(0.0), vec3(1.0));
    vec3 _e61 = c;
    return vec4((_e61 * color_1.w), color_1.w);
}
void main() {
    vec2 corner = _vs2fs_location0;
    vec2 _e3 = _group_0_binding_0_fs.area;
    vec2 _e7 = _group_0_binding_0_fs.place;
    vec2 _e11 = _group_0_binding_0_fs.whole;
    vec2 uv_4 = (((corner * _e3) + _e7) / _e11);
    vec4 _e13 = triangle_read(uv_4);
    vec4 _e14 = apply(_e13, uv_4);
    _fs2p_location0 = _e14;
    return;
}
`,
  flash: `#version 300 es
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
    vec3 color;
    float amount;
};
struct TriangleCorner {
    vec4 position;
    vec2 corner;
};
layout(std140) uniform TrianglePass_block_0Fragment { TrianglePass _group_0_binding_0_fs; };
uniform highp sampler2D _group_0_binding_1_fs;
layout(std140) uniform Settings_block_1Fragment { Settings _group_1_binding_0_fs; };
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
    vec3 _e5 = _group_1_binding_0_fs.color;
    float _e10 = _group_1_binding_0_fs.amount;
    return vec4(mix(color_1.xyz, (_e5 * color_1.w), _e10), color_1.w);
}
void main() {
    vec2 corner = _vs2fs_location0;
    vec2 _e3 = _group_0_binding_0_fs.area;
    vec2 _e7 = _group_0_binding_0_fs.place;
    vec2 _e11 = _group_0_binding_0_fs.whole;
    vec2 uv_4 = (((corner * _e3) + _e7) / _e11);
    vec4 _e13 = triangle_read(uv_4);
    vec4 _e14 = apply(_e13, uv_4);
    _fs2p_location0 = _e14;
    return;
}
`,
  dissolve: `#version 300 es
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
    vec3 edgeColor;
    float amount;
};
struct TriangleCorner {
    vec4 position;
    vec2 corner;
};
layout(std140) uniform TrianglePass_block_0Fragment { TrianglePass _group_0_binding_0_fs; };
uniform highp sampler2D _group_0_binding_1_fs;
layout(std140) uniform Settings_block_1Fragment { Settings _group_1_binding_0_fs; };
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
float hash(vec2 cell) {
    vec3 p = vec3(0.0);
    p = fract((vec3(cell.xyx) * 0.1031));
    vec3 _e7 = p;
    vec3 _e8 = p;
    vec3 _e9 = p;
    p = (_e7 + vec3(dot(_e8, (_e9.yzx + vec3(33.33)))));
    float _e18 = p.x;
    float _e20 = p.y;
    float _e23 = p.z;
    return fract(((_e18 + _e20) * _e23));
}
float noise(vec2 at) {
    vec2 cell_1 = floor(at);
    vec2 part = fract(at);
    vec2 mixed = ((part * part) * (vec2(3.0) - (2.0 * part)));
    float _e10 = hash(cell_1);
    float _e15 = hash((cell_1 + vec2(1.0, 0.0)));
    float top = mix(_e10, _e15, mixed.x);
    float _e22 = hash((cell_1 + vec2(0.0, 1.0)));
    float _e27 = hash((cell_1 + vec2(1.0, 1.0)));
    float bottom = mix(_e22, _e27, mixed.x);
    return mix(top, bottom, mixed.y);
}
vec4 apply(vec4 color_1, vec2 uv_3) {
    vec2 _e2 = pictureSize();
    vec2 at_1 = (uv_3 * _e2);
    float _e6 = noise((at_1 * 5.0));
    float _e11 = noise((at_1 * 13.0));
    float grain = ((0.65 * _e6) + (0.35 * _e11));
    float _e17 = _group_1_binding_0_fs.amount;
    float gone = (_e17 * 1.1);
    if ((grain < (gone - 0.1))) {
        return vec4(0.0);
    }
    if ((grain < gone)) {
        vec3 _e28 = _group_1_binding_0_fs.edgeColor;
        return (vec4(_e28, 1.0) * color_1.w);
    }
    return color_1;
}
void main() {
    vec2 corner = _vs2fs_location0;
    vec2 _e3 = _group_0_binding_0_fs.area;
    vec2 _e7 = _group_0_binding_0_fs.place;
    vec2 _e11 = _group_0_binding_0_fs.whole;
    vec2 uv_4 = (((corner * _e3) + _e7) / _e11);
    vec4 _e13 = triangle_read(uv_4);
    vec4 _e14 = apply(_e13, uv_4);
    _fs2p_location0 = _e14;
    return;
}
`,
  bright: `#version 300 es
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
    float threshold;
};
struct TriangleCorner {
    vec4 position;
    vec2 corner;
};
layout(std140) uniform TrianglePass_block_0Fragment { TrianglePass _group_0_binding_0_fs; };
uniform highp sampler2D _group_0_binding_1_fs;
layout(std140) uniform Settings_block_1Fragment { Settings _group_1_binding_0_fs; };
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
    float most = max(max(color_1.x, color_1.y), color_1.z);
    float _e9 = _group_1_binding_0_fs.threshold;
    return ((color_1 * max((most - _e9), 0.0)) / vec4(max(most, 0.0001)));
}
void main() {
    vec2 corner = _vs2fs_location0;
    vec2 _e3 = _group_0_binding_0_fs.area;
    vec2 _e7 = _group_0_binding_0_fs.place;
    vec2 _e11 = _group_0_binding_0_fs.whole;
    vec2 uv_4 = (((corner * _e3) + _e7) / _e11);
    vec4 _e13 = triangle_read(uv_4);
    vec4 _e14 = apply(_e13, uv_4);
    _fs2p_location0 = _e14;
    return;
}
`,
  add: `#version 300 es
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
};
struct TriangleCorner {
    vec4 position;
    vec2 corner;
};
layout(std140) uniform TrianglePass_block_0Fragment { TrianglePass _group_0_binding_0_fs; };
uniform highp sampler2D _group_0_binding_1_fs;
layout(std140) uniform Settings_block_1Fragment { Settings _group_1_binding_0_fs; };
uniform highp sampler2D _group_0_binding_3_fs;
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
vec4 other(vec2 uv_3) {
    vec2 _e3 = triangle_place(uv_3);
    vec4 _e5 = textureLod(_group_0_binding_3_fs, vec2(_e3), 0.0);
    return _e5;
}
vec4 apply(vec4 color_1, vec2 uv_4) {
    vec4 _e2 = other(uv_4);
    float _e5 = _group_1_binding_0_fs.strength;
    return clamp((color_1 + (_e2 * _e5)), vec4(0.0), vec4(1.0));
}
void main() {
    vec2 corner = _vs2fs_location0;
    vec2 _e3 = _group_0_binding_0_fs.area;
    vec2 _e7 = _group_0_binding_0_fs.place;
    vec2 _e11 = _group_0_binding_0_fs.whole;
    vec2 uv_5 = (((corner * _e3) + _e7) / _e11);
    vec4 _e13 = triangle_read(uv_5);
    vec4 _e14 = apply(_e13, uv_5);
    _fs2p_location0 = _e14;
    return;
}
`,
  pixelate: `#version 300 es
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
    float size;
};
struct TriangleCorner {
    vec4 position;
    vec2 corner;
};
layout(std140) uniform TrianglePass_block_0Fragment { TrianglePass _group_0_binding_0_fs; };
uniform highp sampler2D _group_0_binding_1_fs;
layout(std140) uniform Settings_block_1Fragment { Settings _group_1_binding_0_fs; };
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
    float _e4 = _group_1_binding_0_fs.size;
    float size = max(_e4, 1.0);
    vec2 _e9 = _group_0_binding_0_fs.whole;
    vec2 middle = (_e9 / vec2(2.0));
    vec2 _e15 = _group_0_binding_0_fs.whole;
    vec2 at = (((floor((((uv_3 * _e15) - middle) / vec2(size))) + vec2(0.5)) * size) + middle);
    vec2 _e28 = _group_0_binding_0_fs.whole;
    vec4 _e30 = triangle_read((at / _e28));
    return _e30;
}
void main() {
    vec2 corner = _vs2fs_location0;
    vec2 _e3 = _group_0_binding_0_fs.area;
    vec2 _e7 = _group_0_binding_0_fs.place;
    vec2 _e11 = _group_0_binding_0_fs.whole;
    vec2 uv_4 = (((corner * _e3) + _e7) / _e11);
    vec4 _e13 = triangle_read(uv_4);
    vec4 _e14 = apply(_e13, uv_4);
    _fs2p_location0 = _e14;
    return;
}
`,
  wave: `#version 300 es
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
    float amount;
};
struct TriangleCorner {
    vec4 position;
    vec2 corner;
};
layout(std140) uniform TrianglePass_block_0Fragment { TrianglePass _group_0_binding_0_fs; };
uniform highp sampler2D _group_0_binding_1_fs;
layout(std140) uniform Settings_block_1Fragment { Settings _group_1_binding_0_fs; };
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
    vec2 _e2 = pictureSize();
    vec2 at = (uv_3 * _e2);
    float time = _group_0_binding_0_fs.time;
    vec2 offset = vec2(sin(((at.y * 4.0) + (time * 3.0))), (0.5 * cos(((at.x * 3.0) + (time * 2.5)))));
    float _e26 = _group_1_binding_0_fs.amount;
    vec4 _e32 = triangle_read(((at + ((offset * _e26) * 0.1)) / _e2));
    return _e32;
}
void main() {
    vec2 corner = _vs2fs_location0;
    vec2 _e3 = _group_0_binding_0_fs.area;
    vec2 _e7 = _group_0_binding_0_fs.place;
    vec2 _e11 = _group_0_binding_0_fs.whole;
    vec2 uv_4 = (((corner * _e3) + _e7) / _e11);
    vec4 _e13 = triangle_read(uv_4);
    vec4 _e14 = apply(_e13, uv_4);
    _fs2p_location0 = _e14;
    return;
}
`,
  sway: `#version 300 es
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
    float amount;
};
struct TriangleCorner {
    vec4 position;
    vec2 corner;
};
layout(std140) uniform TrianglePass_block_0Fragment { TrianglePass _group_0_binding_0_fs; };
uniform highp sampler2D _group_0_binding_1_fs;
layout(std140) uniform Settings_block_1Fragment { Settings _group_1_binding_0_fs; };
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
    float height = clamp((1.0 - uv_3.y), 0.0, 1.0);
    vec2 _e8 = pictureSize();
    float time = _group_0_binding_0_fs.time;
    float _e23 = _group_1_binding_0_fs.amount;
    float bend = ((((((sin((time * 1.7)) + (0.4 * sin((time * 3.9)))) * _e23) * 0.15) * _e8.y) * height) * height);
    vec4 _e36 = triangle_read((uv_3 - vec2((bend / _e8.x), 0.0)));
    return _e36;
}
void main() {
    vec2 corner = _vs2fs_location0;
    vec2 _e3 = _group_0_binding_0_fs.area;
    vec2 _e7 = _group_0_binding_0_fs.place;
    vec2 _e11 = _group_0_binding_0_fs.whole;
    vec2 uv_4 = (((corner * _e3) + _e7) / _e11);
    vec4 _e13 = triangle_read(uv_4);
    vec4 _e14 = apply(_e13, uv_4);
    _fs2p_location0 = _e14;
    return;
}
`,
  vignette: `#version 300 es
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
    float amount;
};
struct TriangleCorner {
    vec4 position;
    vec2 corner;
};
layout(std140) uniform TrianglePass_block_0Fragment { TrianglePass _group_0_binding_0_fs; };
uniform highp sampler2D _group_0_binding_1_fs;
layout(std140) uniform Settings_block_1Fragment { Settings _group_1_binding_0_fs; };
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
    float _e4 = _group_1_binding_0_fs.amount;
    float shade = (1.0 - (_e4 * smoothstep(0.3, 0.8, length((uv_3 - vec2(0.5))))));
    return vec4((color_1.xyz * shade), color_1.w);
}
void main() {
    vec2 corner = _vs2fs_location0;
    vec2 _e3 = _group_0_binding_0_fs.area;
    vec2 _e7 = _group_0_binding_0_fs.place;
    vec2 _e11 = _group_0_binding_0_fs.whole;
    vec2 uv_4 = (((corner * _e3) + _e7) / _e11);
    vec4 _e13 = triangle_read(uv_4);
    vec4 _e14 = apply(_e13, uv_4);
    _fs2p_location0 = _e14;
    return;
}
`,
  scanlines: `#version 300 es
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
    float amount;
};
struct TriangleCorner {
    vec4 position;
    vec2 corner;
};
layout(std140) uniform TrianglePass_block_0Fragment { TrianglePass _group_0_binding_0_fs; };
uniform highp sampler2D _group_0_binding_1_fs;
layout(std140) uniform Settings_block_1Fragment { Settings _group_1_binding_0_fs; };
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
    float height = _group_0_binding_0_fs.whole.y;
    float line = max((height / 240.0), 2.0);
    float _e12 = _group_1_binding_0_fs.amount;
    float shade = (1.0 - (_e12 * step(0.5, fract(((uv_3.y * height) / line)))));
    return vec4((color_1.xyz * shade), color_1.w);
}
void main() {
    vec2 corner = _vs2fs_location0;
    vec2 _e3 = _group_0_binding_0_fs.area;
    vec2 _e7 = _group_0_binding_0_fs.place;
    vec2 _e11 = _group_0_binding_0_fs.whole;
    vec2 uv_4 = (((corner * _e3) + _e7) / _e11);
    vec4 _e13 = triangle_read(uv_4);
    vec4 _e14 = apply(_e13, uv_4);
    _fs2p_location0 = _e14;
    return;
}
`,
  chromaticAberration: `#version 300 es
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
    float amount;
};
struct TriangleCorner {
    vec4 position;
    vec2 corner;
};
layout(std140) uniform TrianglePass_block_0Fragment { TrianglePass _group_0_binding_0_fs; };
uniform highp sampler2D _group_0_binding_1_fs;
layout(std140) uniform Settings_block_1Fragment { Settings _group_1_binding_0_fs; };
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
    float _e7 = _group_1_binding_0_fs.amount;
    vec2 offset = (((uv_3 - vec2(0.5)) * _e7) * 0.03);
    vec4 _e12 = triangle_read((uv_3 + offset));
    vec4 _e14 = triangle_read((uv_3 - offset));
    return vec4(_e12.x, color_1.y, _e14.z, max(color_1.w, max(_e12.w, _e14.w)));
}
void main() {
    vec2 corner = _vs2fs_location0;
    vec2 _e3 = _group_0_binding_0_fs.area;
    vec2 _e7 = _group_0_binding_0_fs.place;
    vec2 _e11 = _group_0_binding_0_fs.whole;
    vec2 uv_4 = (((corner * _e3) + _e7) / _e11);
    vec4 _e13 = triangle_read(uv_4);
    vec4 _e14 = apply(_e13, uv_4);
    _fs2p_location0 = _e14;
    return;
}
`,
  curtain: `#version 300 es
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
    vec3 color;
    float amount;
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
    vec4 _e5 = textureLod(_group_1_binding_1_fs, vec2(uv_3), 0.0);
    vec4 _e6 = triangle_straight(_e5);
    float when = _e6.x;
    float _e10 = _group_1_binding_0_fs.amount;
    float line = (_e10 * 1.05);
    float covered = (1.0 - smoothstep((line - 0.05), line, when));
    vec3 _e20 = _group_1_binding_0_fs.color;
    return mix(color_1, vec4(_e20, 1.0), covered);
}
void main() {
    vec2 corner = _vs2fs_location0;
    vec2 _e3 = _group_0_binding_0_fs.area;
    vec2 _e7 = _group_0_binding_0_fs.place;
    vec2 _e11 = _group_0_binding_0_fs.whole;
    vec2 uv_4 = (((corner * _e3) + _e7) / _e11);
    vec4 _e13 = triangle_read(uv_4);
    vec4 _e14 = apply(_e13, uv_4);
    _fs2p_location0 = _e14;
    return;
}
`,
  shrink: `#version 300 es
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
    vec2 size;
};
struct TriangleCorner {
    vec4 position;
    vec2 corner;
};
layout(std140) uniform TrianglePass_block_0Fragment { TrianglePass _group_0_binding_0_fs; };
uniform highp sampler2D _group_0_binding_1_fs;
layout(std140) uniform Settings_block_1Fragment { Settings _group_1_binding_0_fs; };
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
    vec4 sum = vec4(0.0);
    float total = 0.0;
    float y = 0.0;
    float x = 0.0;
    vec2 _e4 = _group_1_binding_0_fs.size;
    vec2 _e7 = _group_0_binding_0_fs.area;
    vec2 covered = (_e4 / _e7);
    vec2 _e11 = _group_0_binding_0_fs.area;
    vec2 start = (floor((uv_3 * _e11)) * covered);
    vec2 _e18 = _group_1_binding_0_fs.size;
    vec2 end = min((start + covered), _e18);
    y = floor(start.y);
    bool loop_init = true;
    while(true) {
        if (!loop_init) {
            float _e71 = y;
            y = (_e71 + 1.0);
        }
        loop_init = false;
        float _e28 = y;
        if ((_e28 < end.y)) {
        } else {
            break;
        }
        {
            float _e31 = y;
            float _e36 = y;
            float high = (min((_e31 + 1.0), end.y) - max(_e36, start.y));
            x = floor(start.x);
            bool loop_init_1 = true;
            while(true) {
                if (!loop_init_1) {
                    float _e68 = x;
                    x = (_e68 + 1.0);
                }
                loop_init_1 = false;
                float _e43 = x;
                if ((_e43 < end.x)) {
                } else {
                    break;
                }
                {
                    float _e46 = x;
                    float _e51 = x;
                    float part = (high * (min((_e46 + 1.0), end.x) - max(_e51, start.x)));
                    vec4 _e56 = sum;
                    float _e58 = x;
                    float _e59 = y;
                    vec4 _e63 = texelFetch(_group_0_binding_1_fs, ivec2(vec2(_e58, _e59)), 0);
                    sum = (_e56 + (_e63 * part));
                    float _e66 = total;
                    total = (_e66 + part);
                }
            }
        }
    }
    vec4 _e74 = sum;
    float _e75 = total;
    return (_e74 / vec4(_e75));
}
void main() {
    vec2 corner = _vs2fs_location0;
    vec2 _e3 = _group_0_binding_0_fs.area;
    vec2 _e7 = _group_0_binding_0_fs.place;
    vec2 _e11 = _group_0_binding_0_fs.whole;
    vec2 uv_4 = (((corner * _e3) + _e7) / _e11);
    vec4 _e13 = triangle_read(uv_4);
    vec4 _e14 = apply(_e13, uv_4);
    _fs2p_location0 = _e14;
    return;
}
`,
  mask: `#version 300 es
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
struct TriangleCorner {
    vec4 position;
    vec2 corner;
};
layout(std140) uniform TrianglePass_block_0Fragment { TrianglePass _group_0_binding_0_fs; };
uniform highp sampler2D _group_0_binding_1_fs;
uniform highp sampler2D _group_0_binding_3_fs;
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
vec4 other(vec2 uv_3) {
    vec2 _e3 = triangle_place(uv_3);
    vec4 _e5 = textureLod(_group_0_binding_3_fs, vec2(_e3), 0.0);
    return _e5;
}
vec4 apply(vec4 color_1, vec2 uv_4) {
    vec4 _e2 = other(uv_4);
    return (color_1 * _e2.w);
}
void main() {
    vec2 corner = _vs2fs_location0;
    vec2 _e3 = _group_0_binding_0_fs.area;
    vec2 _e7 = _group_0_binding_0_fs.place;
    vec2 _e11 = _group_0_binding_0_fs.whole;
    vec2 uv_5 = (((corner * _e3) + _e7) / _e11);
    vec4 _e13 = triangle_read(uv_5);
    vec4 _e14 = apply(_e13, uv_5);
    _fs2p_location0 = _e14;
    return;
}
`,
  light: `#version 300 es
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
struct TriangleCorner {
    vec4 position;
    vec2 corner;
};
layout(std140) uniform TrianglePass_block_0Fragment { TrianglePass _group_0_binding_0_fs; };
uniform highp sampler2D _group_0_binding_1_fs;
uniform highp sampler2D _group_0_binding_3_fs;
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
vec4 other(vec2 uv_3) {
    vec2 _e3 = triangle_place(uv_3);
    vec4 _e5 = textureLod(_group_0_binding_3_fs, vec2(_e3), 0.0);
    return _e5;
}
vec4 apply(vec4 color_1, vec2 uv_4) {
    vec4 _e3 = other(uv_4);
    return vec4((color_1.xyz * _e3.xyz), color_1.w);
}
void main() {
    vec2 corner = _vs2fs_location0;
    vec2 _e3 = _group_0_binding_0_fs.area;
    vec2 _e7 = _group_0_binding_0_fs.place;
    vec2 _e11 = _group_0_binding_0_fs.whole;
    vec2 uv_5 = (((corner * _e3) + _e7) / _e11);
    vec4 _e13 = triangle_read(uv_5);
    vec4 _e14 = apply(_e13, uv_5);
    _fs2p_location0 = _e14;
    return;
}
`,
  overlay: `#version 300 es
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
struct TriangleCorner {
    vec4 position;
    vec2 corner;
};
layout(std140) uniform TrianglePass_block_0Fragment { TrianglePass _group_0_binding_0_fs; };
uniform highp sampler2D _group_0_binding_1_fs;
uniform highp sampler2D _group_0_binding_3_fs;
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
vec4 other(vec2 uv_3) {
    vec2 _e3 = triangle_place(uv_3);
    vec4 _e5 = textureLod(_group_0_binding_3_fs, vec2(_e3), 0.0);
    return _e5;
}
vec4 apply(vec4 color_1, vec2 uv_4) {
    vec4 _e2 = other(uv_4);
    vec4 _e3 = triangle_straight(color_1);
    vec3 below = _e3.xyz;
    vec4 _e5 = triangle_straight(_e2);
    vec3 above = _e5.xyz;
    vec3 mixed = mix((vec3(1.0) - ((2.0 * (vec3(1.0) - below)) * (vec3(1.0) - above))), ((2.0 * below) * above), lessThan(below, vec3(0.5)));
    float both = (_e2.w * color_1.w);
    vec3 rgb = (((_e2.xyz * (1.0 - color_1.w)) + (color_1.xyz * (1.0 - _e2.w))) + (mixed * both));
    return vec4(rgb, ((_e2.w + color_1.w) - both));
}
void main() {
    vec2 corner = _vs2fs_location0;
    vec2 _e3 = _group_0_binding_0_fs.area;
    vec2 _e7 = _group_0_binding_0_fs.place;
    vec2 _e11 = _group_0_binding_0_fs.whole;
    vec2 uv_5 = (((corner * _e3) + _e7) / _e11);
    vec4 _e13 = triangle_read(uv_5);
    vec4 _e14 = apply(_e13, uv_5);
    _fs2p_location0 = _e14;
    return;
}
`,
};
