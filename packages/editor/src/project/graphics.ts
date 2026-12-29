/** What to do where the browser doesn't have the graphics API that is asked for. */
import type { ProjectFile } from 'triangle/files';
import { RendererUnavailableError } from 'triangle/player';

export type GraphicsApi = 'webgpu' | 'webgl2';

export const AUTOMATIC = 'WebGPU where the browser has it, or else WebGL2. Runs in the most browsers.';

/** The one that is missing, if the other may still work. */
export const missingApi = (error: unknown): GraphicsApi | null => (error instanceof RendererUnavailableError ? error.api : null);

/** What the settings of a project say. */
export type GraphicsChoice = 'auto' | GraphicsApi;
export const CHOICES: Readonly<Record<GraphicsChoice, string>> = { auto: 'Automatic', webgpu: 'WebGPU only', webgl2: 'WebGL2 only' };

export const rendererOf = (file: ProjectFile): GraphicsChoice => file.rendering?.renderer ?? 'auto';

export const API_NAMES: Readonly<Record<GraphicsApi, string>> = { webgpu: 'WebGPU', webgl2: 'WebGL2' };

/** Those that the game may run with. Its shaders have to work with each of them. */
export function apisOf(file: ProjectFile): readonly GraphicsApi[] {
  const renderer = rendererOf(file);
  return renderer === 'auto' ? ['webgpu', 'webgl2'] : [renderer];
}
