import { SpriteRenderer } from './spriteRenderer.ts';
import { RendererUnavailableError, type Renderer, type RendererPreference } from './types.ts';
import { requestDevice } from './webgpu/requestDevice.ts';

export * from './types.ts';

/**
 * Makes a renderer for the canvas. The canvas must be new or only used by a renderer before.
 * Rejects with a `RendererUnavailableError` when the graphics API can't be used here.
 */
export async function createRenderer(
  canvas: HTMLCanvasElement,
  preference: RendererPreference,
): Promise<Renderer> {
  if (preference === 'webgl2') return createWebGl2Renderer(canvas);
  try {
    return await createWebGpuRenderer(canvas);
  } catch (error) {
    if (preference === 'webgpu' || !(error instanceof RendererUnavailableError)) throw error;
    return createWebGl2Renderer(canvas);
  }
}

// The backends are loaded on demand, so a game downloads only the one it draws with.

async function createWebGpuRenderer(canvas: HTMLCanvasElement): Promise<Renderer> {
  const device = await requestDevice();
  const { createWebGpuBackend } = await import('./webgpu/webGpuBackend.ts');
  return new SpriteRenderer(canvas, await createWebGpuBackend(canvas, device));
}

async function createWebGl2Renderer(canvas: HTMLCanvasElement): Promise<Renderer> {
  const { createWebGl2Backend } = await import('./webgl2/webGl2Backend.ts');
  return new SpriteRenderer(canvas, createWebGl2Backend(canvas));
}
