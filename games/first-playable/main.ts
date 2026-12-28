import { startGame, type RendererPreference } from 'triangle/player';

const scripts = import.meta.glob('./scripts/*.ts');

const canvas = document.querySelector('canvas')!;
const status = document.querySelector<HTMLElement>('#status')!;
const message = document.querySelector<HTMLElement>('#message')!;

function show(text: string): void {
  message.textContent = text;
  message.hidden = false;
}

/** `?renderer=webgl2` or `?renderer=webgpu` in the address overrides the project's setting. */
function chosenRenderer(): RendererPreference | undefined {
  const name = new URLSearchParams(location.search).get('renderer');
  return name === 'webgpu' || name === 'webgl2' ? name : undefined;
}

try {
  const renderer = chosenRenderer();
  const game = await startGame({
    canvas,
    project: new URL('project.triangle', document.baseURI),
    loadScript: async (path) => {
      const load = scripts[`./${path}`];
      if (load === undefined) throw new Error('There is no such script in this game');
      return load();
    },
    onError: (error) => {
      console.error(error);
      show(error.message);
    },
    ...(renderer && { renderer }),
  });

  const names = { webgpu: 'WebGPU', webgl2: 'WebGL2' };
  setInterval(() => {
    const { fps, bodies, sprites } = game.stats;
    status.textContent = `${names[game.backend]} · ${Math.round(fps)} fps · ${sprites} sprites · ${bodies} bodies`;
  }, 500);
  document.querySelector('#restart')!.addEventListener('click', () => {
    message.hidden = true;
    void game.restart();
    canvas.focus();
  });
  for (const button of document.querySelectorAll<HTMLElement>('[data-action]')) {
    const { action = '', value } = button.dataset;
    button.addEventListener('pointerdown', () => game.setVirtual(action, Number(value)));
    for (const end of ['pointerup', 'pointercancel', 'pointerleave']) {
      button.addEventListener(end, () => game.setVirtual(action, 0));
    }
  }
  // For the browser console and the tests.
  Object.assign(window, { game });
} catch (error) {
  console.error(error);
  show(error instanceof Error ? error.message : String(error));
}
