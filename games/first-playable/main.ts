import { startGame, type Game, type RendererPreference } from 'triangle/player';

const scripts = import.meta.glob('./scripts/*.ts');

const names = { webgpu: 'WebGPU', webgl2: 'WebGL2' };
const status = document.querySelector<HTMLElement>('#status')!;
const message = document.querySelector<HTMLElement>('#message')!;
const switchButton = document.querySelector<HTMLButtonElement>('#switch')!;
const muteButton = document.querySelector<HTMLButtonElement>('#mute')!;
let game: Game | null = null;
let muted = false;

function show(error: unknown): void {
  console.error(error);
  message.textContent = error instanceof Error ? error.message : String(error);
  message.hidden = false;
}

/** `?renderer=webgl2` or `?renderer=webgpu` in the address overrides the project's setting. */
function chosenRenderer(): RendererPreference | undefined {
  const name = new URLSearchParams(location.search).get('renderer');
  return name === 'webgpu' || name === 'webgl2' ? name : undefined;
}

async function start(renderer: RendererPreference | undefined): Promise<void> {
  message.hidden = true;
  game?.destroy();
  game = null;
  // A canvas stays with the graphics API that it was first used with, so each start gets a new one.
  const old = document.querySelector('canvas')!;
  const canvas = old.cloneNode() as HTMLCanvasElement;
  old.replaceWith(canvas);
  try {
    game = await startGame({
      canvas,
      project: new URL('project.triangle', document.baseURI),
      loadScript: async (path) => {
        const load = scripts[`./${path}`];
        if (load === undefined) throw new Error('There is no such script in this game');
        return load();
      },
      onError: show,
      ...(renderer && { renderer }),
    });
    game.audio.master.muted = muted;
    canvas.focus();
    // For the browser console and the tests.
    Object.assign(window, { game });
  } catch (error) {
    show(error);
  }
  const other = (game?.backend ?? renderer) === 'webgl2' ? 'webgpu' : 'webgl2';
  switchButton.textContent = `Switch to ${names[other]}`;
  switchButton.onclick = () => {
    switchButton.hidden = true;
    void start(other);
  };
  switchButton.hidden = false;
}

setInterval(() => {
  if (game === null) return;
  const { fps, bodies, sprites } = game.stats;
  const sound = game.audio.unlocked ? `${game.audio.playing.length} sounds` : 'Sound starts with a key or click';
  status.textContent = `${names[game.backend]} · ${Math.round(fps)} fps · ${sprites} sprites · ${bodies} bodies · ${sound}`;
}, 500);
document.querySelector('#restart')!.addEventListener('click', () => {
  message.hidden = true;
  void game?.restart();
  document.querySelector('canvas')!.focus();
});
muteButton.addEventListener('click', () => {
  muted = !muted;
  muteButton.textContent = muted ? 'Unmute' : 'Mute';
  muteButton.setAttribute('aria-pressed', String(muted));
  if (game !== null) game.audio.master.muted = muted;
  document.querySelector('canvas')!.focus();
});
for (const button of document.querySelectorAll<HTMLElement>('[data-action]')) {
  const { action = '', value } = button.dataset;
  button.addEventListener('pointerdown', () => game?.setVirtual(action, Number(value)));
  for (const end of ['pointerup', 'pointercancel', 'pointerleave']) {
    button.addEventListener(end, () => game?.setVirtual(action, 0));
  }
}

await start(chosenRenderer());
