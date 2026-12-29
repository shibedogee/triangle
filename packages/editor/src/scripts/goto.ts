/** Shows a place in a script. */
import { batch, signal } from '@preact/signals';
import { kindOf } from 'triangle/files';
import { openScript, openShader, project, workspace } from '../state.ts';
import type { Place } from './build.ts';

/** The place that the script editor should go to. It is taken out when that is done. */
export const wanted = signal<Place | null>(null);

export function goTo(place: Place): void {
  if (!project.peek()?.has(place.path)) return;
  batch(() => {
    if (kindOf(place.path) === 'shader') {
      openShader.value = place.path;
      workspace.value = 'Shaders';
    } else {
      openScript.value = place.path;
      workspace.value = 'Script';
    }
    wanted.value = place;
  });
}
