/**
 * Switches the graphics API of a project. WebGPU has no GLSL, so what someone wrote in it is kept if it
 * can be translated, and put away if not. It can come back once the project is for WebGL2 only again.
 */
import { glslToWgsl, readGlsl } from '@triangle/shaders';
import { API_NAMES, apisOf, CHOICES, type GraphicsApi, type GraphicsChoice, rendererOf } from '../project/graphics.ts';
import { withKey } from '../project/nodes.ts';
import { nameOf, type OpenProject } from '../project/project.ts';
import { ask, messageOf, project, toast } from '../state.ts';
import { goTo } from '../scripts/goto.ts';
import { allByHand, archive, archivesOf, byHandOf, drawsNothing, type Mistake, mistakeIn, putBack, shaderOf } from './by-hand.ts';
import { startNaga } from './naga.ts';
import { createGpuPreview } from './preview.ts';

function setRenderer({ settings, history }: OpenProject, to: GraphicsChoice): void {
  const file = settings.value.peek();
  history.change(settings, `Switch the graphics to ${CHOICES[to]}`, withKey(file, 'rendering', withKey(file.rendering ?? {}, 'renderer', to === 'auto' ? undefined : to)));
}

/** What keeps each file from working. The browser's own WebGPU is asked too, where there is one. */
async function look(open: OpenProject, files: readonly string[], apis: readonly GraphicsApi[]): Promise<ReadonlyMap<string, Mistake | null>> {
  await startNaga();
  const found = new Map(files.map((file) => [file, mistakeIn(file, open.text(file)!, apis)]));
  const gpu = apis.includes('webgpu') && [...found.values()].includes(null) ? await createGpuPreview().catch(() => null) : null;
  if (gpu === null) return found;
  for (const [file, mistake] of found) {
    if (mistake !== null) continue;
    const glsl = open.text(file)!;
    try {
      await gpu.use(readGlsl(file, glsl, glslToWgsl(file, glsl)));
    } catch (error) {
      found.set(file, { message: messageOf(error).split('\n')[0]!, line: 0, column: 0, api: 'webgpu' });
    }
  }
  gpu.destroy();
  return found;
}

export const explain = ({ message, line }: Mistake): string => `${message}${line > 0 ? ` (line ${line})` : ''}`;
const shown = (file: string): string => nameOf(shaderOf(file));

/** Asks first if shaders in GLSL are concerned. False means that nothing was changed. */
export async function switchGraphics(open: OpenProject, to: GraphicsChoice): Promise<boolean> {
  const from = rendererOf(open.settings.value.peek());
  if (from === to) return true;
  const isLeaving = from === 'webgl2';
  const done = isLeaving ? await leaveWebGl2(open, to) : to === 'webgl2' ? await comeToWebGl2(open) : [];
  if (done === null || project.peek() !== open) return false;
  setRenderer(open, to);
  if (done.length === 0) return true;
  const names = done.map(shown).join(', ');
  toast('good', `Switched to ${CHOICES[to]}`, isLeaving ? `Archived what you wrote for ${names}. It comes back if you switch back.` : `What you wrote for ${names} is used again.`, {
    label: 'Switch back', run: () => switchGraphics(open, from),
  });
  return true;
}

/** Returns what was put away, or null if nothing should happen. */
async function leaveWebGl2(open: OpenProject, to: GraphicsChoice): Promise<readonly string[] | null> {
  const files = allByHand(open).filter((file) => !drawsNothing(open, shaderOf(file)));
  if (files.length === 0) return [];
  const found = await look(open, files, to === 'auto' ? ['webgpu', 'webgl2'] : [to]);
  if (project.peek() !== open) return null;
  const kept = files.filter((file) => found.get(file) === null);
  const gone = files.filter((file) => found.get(file) !== null);
  const answer = await ask({
    title: `Switch to ${CHOICES[to]}?`,
    text: `WebGPU has no GLSL, so the shaders that you wrote in it are translated.${gone.length === 0 ? '' : ' What can’t be translated is archived. It stays in the project, and can come back when that is for WebGL2 only again.'}`,
    lists: [
      { title: 'Kept', icon: 'check', items: kept.map((file) => ({ label: shown(file), about: to === 'auto' ? 'WebGL2 runs it as you wrote it, and WebGPU a translation.' : 'WebGPU runs a translation of it.' })) },
      {
        title: 'Archived', icon: 'warning', items: gone.map((file) => {
          const mistake = found.get(file)!;
          const { line, column } = mistake;
          return {
            label: shown(file), about: `${mistake.api === 'webgpu' ? 'WebGPU can’t run it' : 'It has a mistake'}: ${explain(mistake)}. ${shaderOf(file) === file ? 'The picture is drawn without the effect.' : 'The GLSL that is made from its WGSL takes its place.'}`,
            action: { label: line > 0 ? `Show line ${line}` : 'Show it', run: () => goTo({ path: file, line: Math.max(line, 1), column: Math.max(column, 1) }) },
          };
        }),
      },
    ],
    buttons: [{ label: gone.length === 0 ? 'Switch' : `Switch and archive ${gone.length}`, value: 'yes', kind: 'primary' }],
  });
  if (answer === null || project.peek() !== open) return null;
  for (const file of gone) await archive(open, file);
  return gone;
}

/** Returns what was brought back, or null if nothing should happen. */
async function comeToWebGl2(open: OpenProject): Promise<readonly string[] | null> {
  const old = open.filesOfKind('shader').flatMap((shader) => (byHandOf(open, shader) === null || drawsNothing(open, shader) ? archivesOf(open, shader).slice(0, 1) : []));
  if (old.length === 0) return [];
  const found = await look(open, old, ['webgl2']);
  const good = old.filter((file) => found.get(file) === null);
  if (good.length === 0) return [];
  if (project.peek() !== open) return null;
  const them = good.length === 1 ? 'it' : 'them';
  const answer = await ask({
    title: `Switch to ${CHOICES.webgl2}?`, text: 'Some of the GLSL that you wrote was archived. WebGL2 can run it.',
    lists: [{ title: 'Can come back', icon: 'check', items: good.map((file) => ({ label: shown(file), about: drawsNothing(open, shaderOf(file)) ? 'It is drawn without its effect now.' : 'It uses the GLSL that is made from its WGSL now.' })) }],
    buttons: [{ label: 'Only switch', value: 'switch' }, { label: `Switch and bring ${them} back`, value: 'back', kind: 'primary' }],
  });
  if (answer === null || project.peek() !== open) return null;
  if (answer.button !== 'back') return [];
  for (const file of good) await putBack(open, file);
  return good;
}

/** Lets the project take what each browser has, if it insists on the one that is missing here. */
export async function switchToAutomatic(open: OpenProject, missing: GraphicsApi): Promise<boolean> {
  return rendererOf(open.settings.value.peek()) !== missing || switchGraphics(open, 'auto');
}

/** GLSL is written by hand in projects for WebGL2 only. False means that this one stays for WebGPU too. */
export async function forWebGl2Only(open: OpenProject): Promise<boolean> {
  if (rendererOf(open.settings.value.peek()) === 'webgl2') return true;
  const apis = apisOf(open.settings.value.peek()).map((each) => API_NAMES[each]).join(' and ');
  const answer = await ask({
    title: 'Switch to WebGL2 only?', text: `GLSL can be written by hand in projects for WebGL2 only. This one is for ${apis}.\nYou can switch back at any time. What WebGPU can run too is kept then, and the rest is archived.`,
    buttons: [{ label: 'Switch to WebGL2 only', value: 'yes', kind: 'primary' }],
  });
  return answer !== null && switchGraphics(open, 'webgl2');
}
