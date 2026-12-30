import { FRAGMENT_ENTRY, HEAD, READ } from '../render/lighting/module.ts';

/** Draws pictures: the same as `render/spriteShader.ts`, with the corners of the shaders for light. */
export const SPRITES = `${HEAD}
${READ}
@fragment
fn ${FRAGMENT_ENTRY}(corner: Corner) -> @location(0) vec4f {
  return read(corner.more.x & 255u, clamp(corner.uv, corner.frame.xy, corner.frame.zw)) * corner.color;
}
`;
