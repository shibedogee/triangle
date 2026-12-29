/** The page of an exported game, as `triangle/page`. Its HTML comes from the export. */
import { type GameOptions, RendererUnavailableError, startGame } from './player.ts';

export interface PageOptions extends Pick<GameOptions, 'loadScript' | 'renderer' | 'debug'> {
  /** The address of the project file. With `files`, its path. */
  readonly project: string;
  /** For a game that is one HTML file: all its files as `data:` addresses, by path. */
  readonly files?: Readonly<Record<string, string>>;
}

/** Only a name for the files that are in the page. Nothing is ever asked of it. */
const INSIDE = 'https://game.invalid/';

function optionsFor(files: Readonly<Record<string, string>>): Pick<GameOptions, 'fetch'> {
  return {
    fetch: async (url) => {
      const path = decodeURIComponent(new URL(url).pathname.slice(1));
      return Object.hasOwn(files, path) ? fetch(files[path]!) : new Response(null, { status: 404 });
    },
  };
}

function explain(error: unknown): string {
  if (error instanceof RendererUnavailableError) {
    return 'This browser can’t show the game, because neither WebGPU nor WebGL2 works here. A newer browser may help, or turning on hardware acceleration in its settings.';
  }
  return `The game could not start. ${error instanceof Error ? error.message : String(error)}`;
}

/** Starts the game in the canvas of the page, with a bar while it loads, or says why it can't. */
export async function runPage({ project, files, ...options }: PageOptions): Promise<void> {
  const canvas = document.querySelector('canvas')!;
  const progress = document.querySelector('progress');
  const message = document.querySelector<HTMLElement>('#message')!;
  try {
    const game = await startGame({
      debug: false,
      ...options,
      canvas,
      project: files === undefined ? new URL(project, document.baseURI) : INSIDE + project,
      ...(files !== undefined && optionsFor(files)),
      onProgress: (done) => {
        if (progress !== null) progress.value = done;
      },
    });
    canvas.focus();
    // For the browser's console.
    Object.assign(window, { game });
  } catch (error) {
    console.error(error);
    message.textContent = explain(error);
    message.hidden = false;
  }
  progress?.remove();
}
