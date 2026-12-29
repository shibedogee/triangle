diagnostic(off, derivative_uniformity);
struct TrianglePass {
    place: vec2<f32>,
    area: vec2<f32>,
    whole: vec2<f32>,
    texel: vec2<f32>,
    meter: f32,
    time: f32,
}

struct TriangleSettings {
    strength: f32,
    tint: vec3<f32>,
}

struct FragmentOutput {
    @location(0) triangle_color: vec4<f32>,
}

const COUNT: i32 = 3i;

@group(0) @binding(0)
var<uniform> triangle_pass: TrianglePass;
@group(0) @binding(1)
var triangle_image: texture_2d<f32>;
@group(0) @binding(2)
var triangle_sampler: sampler;
@group(1) @binding(0)
var<uniform> global: TriangleSettings;
@group(1) @binding(1)
var triangle_image_1_: texture_2d<f32>;
@group(1) @binding(2)
var triangle_sampler_1_: sampler;
var<private> triangle_corner_1: vec2<f32>;
var<private> triangle_color: vec4<f32>;
var<private> gl_FragCoord_1: vec4<f32>;

fn triangle_read(uv: vec2<f32>) -> vec4<f32> {
    var uv_1: vec2<f32>;
    var pixel: vec2<f32>;

    uv_1 = uv;
    let _e25 = uv_1;
    let _e26 = triangle_pass;
    let _e29 = triangle_pass;
    let _e34 = triangle_pass;
    pixel = clamp(((_e25 * _e26.whole) - _e29.place), vec2(0.5f), (_e34.area - vec2(0.5f)));
    let _e41 = pixel;
    let _e42 = triangle_pass;
    let _e46 = textureSampleLevel(triangle_image, triangle_sampler, (_e41 * _e42.texel), 0f);
    return _e46;
}

fn picture(uv_2: vec2<f32>) -> vec4<f32> {
    var uv_3: vec2<f32>;
    var color: vec4<f32>;

    uv_3 = uv_2;
    let _e25 = uv_3;
    let _e26 = triangle_read(_e25);
    color = _e26;
    let _e28 = color;
    let _e30 = color;
    let _e35 = (_e28.xyz / vec3(max(_e30.w, 0.00001f)));
    let _e36 = color;
    return vec4<f32>(_e35.x, _e35.y, _e35.z, _e36.w);
}

fn pictureSize() -> vec2<f32> {
    let _e23 = triangle_pass;
    let _e25 = triangle_pass;
    return (_e23.whole / vec2(_e25.meter));
}

fn turn(place: ptr<function, vec2<f32>>, angle: f32) {
    var angle_1: f32;

    angle_1 = angle;
    let _e27 = angle_1;
    let _e29 = angle_1;
    let _e31 = angle_1;
    let _e34 = angle_1;
    let _e39 = (*place);
    (*place) = ((mat2x2<f32>(vec2<f32>(cos(_e27), sin(_e29)), vec2<f32>(-(sin(_e31)), cos(_e34))) * (_e39 - vec2(0.5f))) + vec2(0.5f));
    return;
}

fn apply(color_1: vec4<f32>, uv_4: vec2<f32>) -> vec4<f32> {
    var color_2: vec4<f32>;
    var uv_5: vec2<f32>;
    var sum: vec4<f32> = vec4(0f);
    var i: i32 = 0i;
    var place_1: vec2<f32>;

    color_2 = color_1;
    uv_5 = uv_4;
    let _e28 = uv_5;
    let _e30 = pictureSize();
    if ((_e28.y * _e30.y) < 0.0625f) {
        return vec4<f32>(1f, 0f, 0f, 1f);
    }
    loop {
        let _e45 = i;
        if !((_e45 < COUNT)) {
            break;
        }
        {
            let _e51 = uv_5;
            place_1 = _e51;
            let _e54 = i;
            turn((&place_1), (f32(_e54) * 0.4f));
            let _e59 = sum;
            let _e60 = place_1;
            let _e61 = picture(_e60);
            sum = (_e59 + (_e61 / vec4(3f)));
        }
        continuing {
            let _e48 = i;
            i = (_e48 + 1i);
        }
    }
    let _e67 = uv_5;
    if (_e67.x < 0.5f) {
        {
            let _e71 = sum;
            let _e74 = sum;
            let _e77 = (vec3(1f) - _e74.xyz);
            sum.x = _e77.x;
            sum.y = _e77.y;
            sum.z = _e77.z;
            let _e85 = sum;
            let _e87 = uv_5;
            let _e91 = textureSample(triangle_image_1_, triangle_sampler_1_, vec2<f32>(_e87.y, 0.5f));
            sum.y = (_e85.y * _e91.x);
        }
    }
    let _e96 = sum;
    let _e98 = gl_FragCoord_1;
    sum.z = (_e96.z + ((_e98.y - (floor((_e98.y / 2f)) * 2f)) * 0.1f));
    let _e108 = color_2;
    let _e110 = sum;
    let _e112 = global.tint;
    let _e114 = global.strength;
    let _e116 = mix(_e108.xyz, (_e110.xyz * _e112), vec3(_e114));
    let _e117 = color_2;
    return vec4<f32>(_e116.x, _e116.y, _e116.z, _e117.w);
}

fn main_1() {
    var uv_6: vec2<f32>;
    var result: vec4<f32>;
    var alpha: f32;

    let _e25 = triangle_corner_1;
    let _e26 = triangle_pass;
    let _e29 = triangle_pass;
    let _e32 = triangle_pass;
    uv_6 = (((_e25 * _e26.area) + _e29.place) / _e32.whole);
    let _e36 = uv_6;
    let _e37 = picture(_e36);
    let _e38 = uv_6;
    let _e39 = apply(_e37, _e38);
    result = _e39;
    let _e41 = result;
    alpha = clamp(_e41.w, 0f, 1f);
    let _e47 = result;
    let _e54 = alpha;
    let _e55 = (clamp(_e47.xyz, vec3(0f), vec3(1f)) * _e54);
    let _e56 = alpha;
    triangle_color = vec4<f32>(_e55.x, _e55.y, _e55.z, _e56);
    return;
}

@fragment
fn triangle_fragment(@location(0) triangle_corner: vec2<f32>, @builtin(position) gl_FragCoord: vec4<f32>) -> FragmentOutput {
    triangle_corner_1 = triangle_corner;
    gl_FragCoord_1 = gl_FragCoord;
    main_1();
    let _e36 = triangle_color;
    return FragmentOutput(_e36);
}


struct TriangleCorner {
  @builtin(position) position: vec4f,
  @location(0) corner: vec2f,
}

@vertex
fn triangle_vertex(@location(0) aCorner: vec2f) -> TriangleCorner {
  return TriangleCorner(vec4f(2.0 * aCorner.x - 1.0, 1.0 - 2.0 * aCorner.y, 0.0, 1.0), aCorner);
}

