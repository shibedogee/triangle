/** Repairs a project file that the editor can't open, so that the project can be opened at all. */
import { FileError, type ProjectFile, readProject } from 'triangle/files';
import { meant } from '../scripts/spelling.ts';
import { formatJson } from './format.ts';
import { PROJECT_FILE } from './project.ts';
import { changeAt, repaired, stepsOf, valueAt } from './spots.ts';

/** The text without what is wrong in it: the engine's own values hold there again. Null if that doesn't help. */
export function mended(text: string, name: string, startScene = ''): string | null {
  let value: unknown;
  try {
    value = JSON.parse(repaired(text) ?? text);
  } catch {
    return null;
  }
  // Each turn solves one mistake.
  for (let turn = 0; turn < 100; turn++) {
    try {
      readProject(value as ProjectFile, PROJECT_FILE);
      return formatJson(value as object);
    } catch (error) {
      if (!(error instanceof FileError) || error.place === null) return null;
      const steps = stepsOf(value, error.place.path);
      const { unknown } = error;
      const before = value;
      if (unknown?.kind === 'key') {
        const near = meant(unknown.name, unknown.known);
        value = changeAt(value, steps, (each) => Object.fromEntries(Object.entries(each as object).flatMap(([key, item]) => (key !== unknown.name ? [[key, item]] : near === null || near in (each as object) ? [] : [[near, item]]))));
      } else if (steps[0] === 'name') value = changeAt(value, ['name'], () => name);
      else if (steps[0] === 'startScene') value = changeAt(value, ['startScene'], () => startScene);
      else if (steps.length > 0 && valueAt(value, steps) !== undefined && steps[0] !== 'format') value = changeAt(value, steps, () => undefined);
      // Something is missing in what holds it.
      else if (steps.length > 1) value = changeAt(value, steps.slice(0, -1), () => undefined);
      if (value === before) return null;
    }
  }
  return null;
}
