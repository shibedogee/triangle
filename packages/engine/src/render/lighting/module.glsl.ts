// Made by `npm run shaders` from module.ts. Don't change it by hand.
import type { LightingName } from './module.ts';

export const LIGHTING_GLSL: Readonly<Record<LightingName, string>> = {
  surface: `#version 300 es
precision highp float;
precision highp int;
struct GlobalUniforms {
    mat3x3 uProjectionMatrix;
    mat3x3 uWorldTransformMatrix;
    vec4 uWorldColorAlpha;
    vec2 uResolution;
};
struct Corner {
    vec4 position;
    vec2 uv;
    vec4 frame;
    vec4 color;
    uvec2 more;
};
uniform highp sampler2D _group_1_binding_0_fs;
uniform highp sampler2D _group_1_binding_2_fs;
uniform highp sampler2D _group_1_binding_4_fs;
uniform highp sampler2D _group_1_binding_6_fs;
uniform highp sampler2D _group_1_binding_8_fs;
uniform highp sampler2D _group_1_binding_10_fs;
uniform highp sampler2D _group_1_binding_12_fs;
uniform highp sampler2D _group_1_binding_14_fs;
uniform highp sampler2D _group_1_binding_16_fs;
uniform highp sampler2D _group_1_binding_18_fs;
uniform highp sampler2D _group_1_binding_20_fs;
uniform highp sampler2D _group_1_binding_22_fs;
uniform highp sampler2D _group_1_binding_24_fs;
uniform highp sampler2D _group_1_binding_26_fs;
uniform highp sampler2D _group_1_binding_28_fs;
uniform highp sampler2D _group_1_binding_30_fs;
smooth in vec2 _vs2fs_location0;
flat in vec4 _vs2fs_location1;
smooth in vec4 _vs2fs_location2;
flat in uvec2 _vs2fs_location3;
layout(location = 0) out vec4 _fs2p_location0;
vec2 direction(vec2 color) {
    return clamp((((color * 255.0) - vec2(128.0)) / vec2(127.0)), vec2(-1.0), vec2(1.0));
}
vec4 read(uint slot, vec2 uv) {
    vec4 color_1 = vec4(0.0);
    switch(slot) {
        case 0u: {
            vec4 _e6 = textureLod(_group_1_binding_0_fs, vec2(uv), 0.0);
            color_1 = _e6;
            break;
        }
        case 1u: {
            vec4 _e10 = textureLod(_group_1_binding_2_fs, vec2(uv), 0.0);
            color_1 = _e10;
            break;
        }
        case 2u: {
            vec4 _e14 = textureLod(_group_1_binding_4_fs, vec2(uv), 0.0);
            color_1 = _e14;
            break;
        }
        case 3u: {
            vec4 _e18 = textureLod(_group_1_binding_6_fs, vec2(uv), 0.0);
            color_1 = _e18;
            break;
        }
        case 4u: {
            vec4 _e22 = textureLod(_group_1_binding_8_fs, vec2(uv), 0.0);
            color_1 = _e22;
            break;
        }
        case 5u: {
            vec4 _e26 = textureLod(_group_1_binding_10_fs, vec2(uv), 0.0);
            color_1 = _e26;
            break;
        }
        case 6u: {
            vec4 _e30 = textureLod(_group_1_binding_12_fs, vec2(uv), 0.0);
            color_1 = _e30;
            break;
        }
        case 7u: {
            vec4 _e34 = textureLod(_group_1_binding_14_fs, vec2(uv), 0.0);
            color_1 = _e34;
            break;
        }
        case 8u: {
            vec4 _e38 = textureLod(_group_1_binding_16_fs, vec2(uv), 0.0);
            color_1 = _e38;
            break;
        }
        case 9u: {
            vec4 _e42 = textureLod(_group_1_binding_18_fs, vec2(uv), 0.0);
            color_1 = _e42;
            break;
        }
        case 10u: {
            vec4 _e46 = textureLod(_group_1_binding_20_fs, vec2(uv), 0.0);
            color_1 = _e46;
            break;
        }
        case 11u: {
            vec4 _e50 = textureLod(_group_1_binding_22_fs, vec2(uv), 0.0);
            color_1 = _e50;
            break;
        }
        case 12u: {
            vec4 _e54 = textureLod(_group_1_binding_24_fs, vec2(uv), 0.0);
            color_1 = _e54;
            break;
        }
        case 13u: {
            vec4 _e58 = textureLod(_group_1_binding_26_fs, vec2(uv), 0.0);
            color_1 = _e58;
            break;
        }
        case 14u: {
            vec4 _e62 = textureLod(_group_1_binding_28_fs, vec2(uv), 0.0);
            color_1 = _e62;
            break;
        }
        default: {
            vec4 _e66 = textureLod(_group_1_binding_30_fs, vec2(uv), 0.0);
            color_1 = _e66;
            break;
        }
    }
    vec4 _e67 = color_1;
    return _e67;
}
void main() {
    Corner corner = Corner(gl_FragCoord, _vs2fs_location0, _vs2fs_location1, _vs2fs_location2, _vs2fs_location3);
    vec2 uv_1 = clamp(corner.uv, corner.frame.xy, corner.frame.zw);
    uint slot_1 = (corner.more.x & 255u);
    uint map = (corner.more.x >> 8u);
    vec4 _e15 = read(slot_1, uv_1);
    if ((map == 254u)) {
        _fs2p_location0 = (_e15 * corner.color.w);
        return;
    }
    float alpha = (_e15.w * corner.color.w);
    if ((map == 255u)) {
        _fs2p_location0 = vec4(0.0, 0.0, 0.0, alpha);
        return;
    }
    vec4 _e31 = read(map, uv_1);
    vec3 straight = (_e31.xyz / vec3(max(_e31.w, 1e-5)));
    vec2 _e39 = direction(straight.xy);
    vec2 toRight = (_e39 * vec2(1.0, -1.0));
    vec2 _e45 = direction(straight.zz);
    float toViewer = max(_e45.x, 0.0);
    vec2 own = (toRight / vec2(max(length(vec3(toRight, toViewer)), 1e-5)));
    float turn = (float((corner.more.y >> 1u)) * 0.0001917476);
    vec2 x = vec2(cos(turn), sin(turn));
    float side = (1.0 - (2.0 * float((corner.more.y & 1u))));
    vec2 facing = ((x * own.x) + ((vec2(-(x.y), x.x) * side) * own.y));
    _fs2p_location0 = (vec4(((((facing * 127.0) + vec2(128.0)) / vec2(255.0)) * _e31.w), _e31.w, 1.0) * alpha);
    return;
}
`,
  glow: `#version 300 es
precision highp float;
precision highp int;
struct GlobalUniforms {
    mat3x3 uProjectionMatrix;
    mat3x3 uWorldTransformMatrix;
    vec4 uWorldColorAlpha;
    vec2 uResolution;
};
struct Corner {
    vec4 position;
    vec2 uv;
    vec4 frame;
    vec4 color;
    uvec2 more;
};
uniform highp sampler2D _group_1_binding_0_fs;
uniform highp sampler2D _group_1_binding_2_fs;
smooth in vec2 _vs2fs_location0;
flat in vec4 _vs2fs_location1;
smooth in vec4 _vs2fs_location2;
flat in uvec2 _vs2fs_location3;
layout(location = 0) out vec4 _fs2p_location0;
vec2 direction(vec2 color) {
    return clamp((((color * 255.0) - vec2(128.0)) / vec2(127.0)), vec2(-1.0), vec2(1.0));
}
void main() {
    Corner corner = Corner(gl_FragCoord, _vs2fs_location0, _vs2fs_location1, _vs2fs_location2, _vs2fs_location3);
    bool local = false;
    vec4 _e10 = textureLod(_group_1_binding_0_fs, vec2(clamp(corner.uv, corner.frame.xy, corner.frame.zw)), 0.0);
    vec4 light = (_e10 * corner.color);
    vec4 surface = texelFetch(_group_1_binding_2_fs, ivec2(corner.position.xy), 0);
    float mapped = surface.z;
    if (!((mapped == 0.0))) {
        local = (corner.more.y == 0u);
    } else {
        local = true;
    }
    bool _e30 = local;
    if (_e30) {
        _fs2p_location0 = light;
        return;
    }
    vec2 _e34 = direction((surface.xy / vec2(mapped)));
    vec3 normal = vec3(_e34, sqrt(max((1.0 - dot(_e34, _e34)), 0.0)));
    float near = (float((corner.more.y - 1u)) / 65534.0);
    vec3 toLight = vec3(((vec2(1.0) - (2.0 * corner.uv)) * (1.0 - near)), near);
    float bright = max((dot(normal, toLight) / max(length(toLight), 1e-5)), 0.0);
    _fs2p_location0 = (light * mix(1.0, bright, mapped));
    return;
}
`,
};
