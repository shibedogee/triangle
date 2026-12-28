import {
  colorBit,
  compileHighShaderGpuProgram,
  getBatchSamplersUniformGroup,
  GlProgram,
  Shader,
} from 'pixi.js';

/**
 * The shader of PixiJS's own sprites, apart from one thing: it never samples closer than half a
 * pixel to the edge of the sprite's frame, so linear filtering can't mix in the neighbours of the
 * frame in a sheet.
 *
 * Textures have one mip level, so both versions sample level 0. That is allowed inside a branch,
 * where the GPU can't choose a level by itself.
 */
export function createSpriteShader(maxTextures: number): Shader {
  return new Shader({
    glProgram: createGlProgram(maxTextures),
    gpuProgram: compileHighShaderGpuProgram({
      name: 'triangle-sprite',
      bits: [colorBit, sampleFrame(maxTextures)],
    }),
    resources: { batchSamplers: getBatchSamplersUniformGroup(maxTextures) },
  });
}

function sampleFrame(maxTextures: number) {
  const slots = Array.from({ length: maxTextures }, (_, i) => i);
  const bindings = slots.map(
    (i) => `
      @group(1) @binding(${2 * i}) var textureSource${i + 1}: texture_2d<f32>;
      @group(1) @binding(${2 * i + 1}) var textureSampler${i + 1}: sampler;`,
  );
  const cases = slots.map(
    (i) => `
      ${i === maxTextures - 1 ? 'default' : `case ${i}`}: {
        outColor = textureSampleLevel(textureSource${i + 1}, textureSampler${i + 1}, frameUv, 0.0);
      }`,
  );
  return {
    name: 'sample-frame-bit',
    vertex: {
      header: `
        @in aFrame: vec4<f32>;
        @in aTextureId: vec2<u32>;
        @out @interpolate(flat) vFrame: vec4<f32>;
        @out @interpolate(flat) vTextureId: u32;
      `,
      main: `
        vFrame = aFrame;
        vTextureId = aTextureId.x;
      `,
    },
    fragment: {
      header: `
        @in @interpolate(flat) vFrame: vec4<f32>;
        @in @interpolate(flat) vTextureId: u32;
        ${bindings.join('')}
      `,
      main: `
        let frameUv = clamp(vUV, vFrame.xy, vFrame.zw);
        switch vTextureId {${cases.join('')}
        }
      `,
    },
  };
}

/**
 * Written out, because PixiJS puts its parts together as GLSL for WebGL1. The uniforms in the
 * vertex shader are the ones that PixiJS sets for every shader.
 */
function createGlProgram(maxTextures: number): GlProgram {
  const branches = Array.from({ length: maxTextures }, (_, i) => {
    const condition = i === maxTextures - 1 ? '' : `if (vTextureId == ${i}u) `;
    return `${condition}color = textureLod(uTextures[${i}], uv, 0.0);`;
  });
  return new GlProgram({
    name: 'triangle-sprite',
    preferredFragmentPrecision: 'highp',
    vertex: `#version 300 es
      in vec2 aPosition;
      in vec2 aUV;
      in vec4 aFrame;
      in vec4 aColor;
      in vec2 aTextureId;
      out vec2 vUV;
      flat out vec4 vFrame;
      flat out vec4 vColor;
      flat out uint vTextureId;
      uniform mat3 uProjectionMatrix;
      uniform mat3 uWorldTransformMatrix;
      uniform vec4 uWorldColorAlpha;

      void main() {
        vec3 position = uProjectionMatrix * uWorldTransformMatrix * vec3(aPosition, 1.0);
        gl_Position = vec4(position.xy, 0.0, 1.0);
        vUV = aUV;
        vFrame = aFrame;
        vColor = vec4(aColor.rgb * aColor.a, aColor.a) * uWorldColorAlpha;
        vTextureId = uint(aTextureId.x);
      }
    `,
    fragment: `#version 300 es
      in vec2 vUV;
      flat in vec4 vFrame;
      flat in vec4 vColor;
      flat in uint vTextureId;
      out vec4 finalColor;
      uniform sampler2D uTextures[${maxTextures}];

      void main() {
        vec2 uv = clamp(vUV, vFrame.xy, vFrame.zw);
        vec4 color;
        ${branches.join('\n        else ')}
        finalColor = color * vColor;
      }
    `,
  });
}
