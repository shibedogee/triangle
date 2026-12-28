import type { PixiBackend } from './pixiBackend.ts';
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

// PixiJS and the backends are loaded on demand, so a game downloads only the one it draws with.

async function createWebGpuRenderer(canvas: HTMLCanvasElement): Promise<Renderer> {
  // Asks for the device before anything touches the canvas, so that WebGL2 can still use it.
  const { adapter, device } = await requestDevice();
  const { createWebGpuBackend } = await import('./webgpu/webGpuBackend.ts');
  return makeRenderer(canvas, () => createWebGpuBackend(canvas, adapter, device));
}

async function createWebGl2Renderer(canvas: HTMLCanvasElement): Promise<Renderer> {
  const { createWebGl2Backend } = await import('./webgl2/webGl2Backend.ts');
  return makeRenderer(canvas, () => createWebGl2Backend(canvas));
}

async function makeRenderer(
  canvas: HTMLCanvasElement,
  createBackend: () => Promise<PixiBackend>,
): Promise<Renderer> {
  // This registers how sprites are drawn, which has to come before PixiJS makes its renderer.
  const { PixiRenderer } = await import('./pixiRenderer.ts');
  // A canvas can start with a size of 0, and then nothing could be drawn on it.
  canvas.width ||= 1;
  canvas.height ||= 1;
  return new PixiRenderer(canvas, await createBackend());
}
