/** Plays the open project in a tab of its own, as an exported game would. */
import { exportGame, optionsOf } from '@triangle/export';
import { shared } from '../exporting/run.ts';
import { project } from '../state.ts';
import { backend } from '../bars.tsx';
import { renderer, startScene } from './play.ts';

/** With source maps and scripts that can be read, so that the browser's own tools help. */
export async function openInTab(): Promise<void> {
  const open = project.peek()!;
  // Browsers allow it only right after the click.
  const tab = window.open('', '_blank');
  if (tab === null) throw new Error('The browser doesn’t let the editor open a tab. Allow it in the address bar');
  const { document: page } = tab;
  page.title = open.settings.value.peek().name;
  page.body.style.cssText = 'margin: 0; height: 100vh; display: grid; place-items: center; background: #15171c; color: #9aa1b2; font: 14px system-ui, sans-serif';
  page.body.textContent = 'Building the game…';
  try {
    const scene = startScene();
    const api = renderer.peek() === 'auto' ? undefined : backend.peek();
    const game = await exportGame({ ...(await shared(open)), ...optionsOf({ name: 'Tab', sourceMaps: true, minify: false, ...(scene !== null && { startScene: scene }), ...(api && { renderer: api }) }, {}) });
    const address = URL.createObjectURL(new Blob([await game.asPage()], { type: 'text/html' }));
    tab.location.replace(address);
    // The tab needs it until it has read the page.
    setTimeout(() => URL.revokeObjectURL(address), 60_000);
  } catch (error) {
    tab.close();
    throw error;
  }
}
