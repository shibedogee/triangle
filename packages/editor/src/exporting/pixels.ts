/** Reads the pixels of image files exactly as they are in them. A 2D canvas can't, since it multiplies the colors with the alpha. */
import type { Pixels } from '@triangle/export';
import type { Bytes } from '../project/store.ts';

let gl: WebGL2RenderingContext | null | undefined;

function openGl(): WebGL2RenderingContext | null {
  if (gl !== undefined) return gl;
  gl = new OffscreenCanvas(1, 1).getContext('webgl2');
  if (gl === null) return null;
  gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  return gl;
}

/** Null if the browser can't read the file or the graphics card can't take the picture. */
export async function readPixels(data: Bytes): Promise<Pixels | null> {
  const gl = openGl();
  if (gl === null) return null;
  let image: ImageBitmap;
  try {
    // As the engine does it.
    image = await createImageBitmap(new Blob([data]), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  } catch {
    return null;
  }
  const { width, height } = image;
  try {
    if (Math.max(width, height) > (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number)) return null;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return null;
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return gl.getError() === gl.NO_ERROR && !gl.isContextLost() ? { width, height, data: pixels } : null;
  } finally {
    image.close();
  }
}

/** Whether two pictures look the same: the color of what is fully transparent doesn't matter. */
export function isSame(a: Pixels, b: Pixels): boolean {
  if (a.width !== b.width || a.height !== b.height) return false;
  const [one, other] = [a.data, b.data];
  for (let at = 0; at < one.length; at += 4) {
    const alpha = one[at + 3];
    if (alpha !== other[at + 3]) return false;
    if (alpha !== 0 && (one[at] !== other[at] || one[at + 1] !== other[at + 1] || one[at + 2] !== other[at + 2])) return false;
  }
  return true;
}
