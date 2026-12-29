/** What to do where the browser doesn't have the graphics API that is asked for. */
import type { ProjectFile } from 'triangle/files';
import { RendererUnavailableError } from 'triangle/player';
import { withKey } from './nodes.ts';
import type { OpenProject } from './project.ts';

export type GraphicsApi = 'webgpu' | 'webgl2';

export const AUTOMATIC = 'WebGPU where the browser has it, or else WebGL2. Runs in the most browsers.';

/** The one that is missing, if the other may still work. */
export const missingApi = (error: unknown): GraphicsApi | null => (error instanceof RendererUnavailableError ? error.api : null);

export const rendererOf = (file: ProjectFile): 'auto' | GraphicsApi => file.rendering?.renderer ?? 'auto';

/** Lets the project take what each browser has, if it insists on the one that is missing here. */
export function switchToAutomatic({ settings, history }: OpenProject, missing: GraphicsApi): void {
  const file = settings.value.peek();
  if (rendererOf(file) !== missing) return;
  history.change(settings, 'Switch the graphics to Automatic', withKey(file, 'rendering', withKey(file.rendering ?? {}, 'renderer', undefined)));
}
