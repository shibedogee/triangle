import { RendererUnavailableError } from '../types.ts';

/** Gets a WebGPU device without touching the canvas, so that WebGL2 can still use it. */
export async function requestDevice(): Promise<{ adapter: GPUAdapter; device: GPUDevice }> {
  // Typed as always there, but older browsers and insecure pages don't have it.
  const gpu = navigator.gpu as GPU | undefined;
  if (gpu === undefined) {
    throw new RendererUnavailableError(
      isSecureContext
        ? "This browser doesn't have WebGPU. Update it, or set the renderer to auto or webgl2."
        : 'WebGPU only works on pages that are opened with https:// or from localhost.',
      'webgpu',
    );
  }
  const adapter = await gpu.requestAdapter();
  if (adapter === null) {
    throw new RendererUnavailableError(
      'This browser has WebGPU, but no graphics hardware or driver here can run it. ' +
        'Set the renderer to auto or webgl2.',
      'webgpu',
    );
  }
  let device: GPUDevice;
  try {
    // The default limit is 8192 pixels, even where the hardware and WebGL2 can do more.
    const { maxTextureDimension2D } = adapter.limits;
    device = await adapter.requestDevice({ requiredLimits: { maxTextureDimension2D } });
  } catch (cause) {
    throw deviceError(cause);
  }
  // A request can also "succeed" with a device that is lost from the start.
  const lost = await Promise.race([device.lost, null]);
  if (lost !== null) throw deviceError(lost.message);
  return { adapter, device };
}

function deviceError(cause: unknown): RendererUnavailableError {
  return new RendererUnavailableError(
    "WebGPU is there, but the browser couldn't start it. Set the renderer to auto or webgl2.",
    'webgpu',
    { cause },
  );
}
