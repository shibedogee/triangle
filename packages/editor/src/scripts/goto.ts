/** Shows a place in a script. */
import { batch, signal } from '@preact/signals';
import { kindOf } from 'triangle/files';
import { isArchived, shaderOf } from '../shader/by-hand.ts';
import { openArchive, openScript, openShader, project, workspace } from '../state.ts';
import type { Place } from './build.ts';

/** The place that the script editor should go to. It is taken out when that is done. */
export const wanted = signal<Place | null>(null);

export function goTo(place: Place): void {
  if (!project.peek()?.has(place.path)) return;
  batch(() => {
    const shader = shaderOf(place.path);
    if (kindOf(shader) === 'shader') {
      openShader.value = shader;
      openArchive.value = isArchived(place.path) ? place.path : null;
      workspace.value = 'Shaders';
    } else {
      openScript.value = place.path;
      workspace.value = 'Script';
    }
    wanted.value = place;
  });
}
