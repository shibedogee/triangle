import type { PixiBackend } from './pixiBackend.ts';
import { type Quality, RendererUnavailableError, type Renderer, type RendererPreference } from './types.ts';
import { requestDevice } from './webgpu/requestDevice.ts';

export * from './types.ts';

/**
 * Makes a renderer for the canvas. The canvas must be new or only used by a renderer before.
 * Rejects with a `RendererUnavailableError` when the graphics API can't be used here.
 */
export async function createRenderer(
  canvas: HTMLCanvasElement,
  preference: RendererPreference,
  quality: Quality = {},
): Promise<Renderer> {
  if (preference === 'webgl2') return createWebGl2Renderer(canvas, quality);
  try {
    return await createWebGpuRenderer(canvas, quality);
  } catch (error) {
    if (preference === 'webgpu' || !(error instanceof RendererUnavailableError)) throw error;
  }
  try {
    return await createWebGl2Renderer(canvas, quality);
  } catch (error) {
    if (!(error instanceof RendererUnavailableError)) throw error;
    // Players read this one. There is no Canvas 2D fallback, on purpose.
    throw new RendererUnavailableError(
      'This game needs WebGPU or WebGL2, and this browser offers neither. Update the browser, or ' +
        'turn on hardware acceleration in its settings.',
      null,
      { cause: error },
    );
  }
}

// PixiJS and the backends are loaded on demand, so a game downloads only the one it draws with.

async function createWebGpuRenderer(canvas: HTMLCanvasElement, quality: Quality): Promise<Renderer> {
  // Asks for the device before anything touches the canvas, so that WebGL2 can still use it.
  const { adapter, device } = await requestDevice();
  const { createWebGpuBackend } = await import('./webgpu/webGpuBackend.ts');
  return makeRenderer(canvas, quality, (antialias) => createWebGpuBackend(canvas, adapter, device, antialias));
}

async function createWebGl2Renderer(canvas: HTMLCanvasElement, quality: Quality): Promise<Renderer> {
  const { createWebGl2Backend } = await import('./webgl2/webGl2Backend.ts');
  return makeRenderer(canvas, quality, (antialias) => createWebGl2Backend(canvas, antialias));
}

async function makeRenderer(
  canvas: HTMLCanvasElement,
  quality: Quality,
  createBackend: (antialias: boolean) => Promise<PixiBackend>,
): Promise<Renderer> {
  // This registers how sprites are drawn, which has to come before PixiJS makes its renderer.
  const { PixiRenderer } = await import('./pixiRenderer.ts');
  // A canvas can start with a size of 0, and then nothing could be drawn on it.
  canvas.width ||= 1;
  canvas.height ||= 1;
  return new PixiRenderer(canvas, await createBackend(quality.antialias ?? false), quality);
}
