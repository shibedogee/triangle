/** The page of an exported game, as `triangle/page`. Its HTML comes from the export. */
import { LoadError } from './errors.ts';
import { addFullscreenButton } from './fullscreen-button.ts';
import { connectHost } from './host/channel.ts';
import { HostSession } from './host/session.ts';
import { type GameOptions, RendererUnavailableError, startGame } from './player.ts';

export interface PageOptions extends Pick<GameOptions, 'loadScript' | 'renderer' | 'debug' | 'pauseWhenHidden'> {
  /** The address of the project file. With `files`, its path. */
  readonly project: string;
  /** For a game that is one HTML file: all its files as `data:` addresses, by path. */
  readonly files?: Readonly<Record<string, string>>;
  /** Adds a button that lets the game fill the screen. */
  readonly fullscreen?: boolean;
}

/** Only a name for the files that are in the page. Nothing is ever asked of it. */
const INSIDE = 'https://game.invalid/';

function optionsFor(files: Readonly<Record<string, string>>): Pick<GameOptions, 'fetch'> {
  return {
    fetch: async (url) => {
      const path = decodeURIComponent(new URL(url).pathname.slice(1));
      if (Object.hasOwn(files, path)) return fetch(files[path]!);
      throw new LoadError(path, `${path} is not in this export. If the project has it, it was left out because nothing names it. Export without leaving files out, or list it under "files" in the project file`, { isMissing: true });
    },
  };
}

function explain(error: unknown): string {
  if (error instanceof RendererUnavailableError) {
    const reason = error.api === null
      ? 'This browser can’t show the game, because neither WebGPU nor WebGL2 works here.'
      : `This game needs ${error.api === 'webgpu' ? 'WebGPU' : 'WebGL2'}, which doesn’t work in this browser.`;
    return `${reason} A newer browser may help, or turning on hardware acceleration in its settings.`;
  }
  const text = error instanceof Error ? error.message : String(error);
  // The browser's console has all of it.
  return `The game could not start. ${text.length > 600 ? `${text.slice(0, 500).toWellFormed()}…` : text}`;
}

/** Gives the canvas a size in the middle of the page. 0 lets it fill the page, as the HTML says. */
function resizeCanvas(canvas: HTMLCanvasElement, width: number, height: number): void {
  const fills = width === 0 || height === 0;
  const { style } = canvas;
  [style.position, style.inset, style.margin] = fills ? ['', '', ''] : ['fixed', '0', 'auto'];
  [style.width, style.height] = fills ? ['', ''] : [`${width}px`, `${height}px`];
}

/** Shows the page that the export was given for browsers that can't run the game. False if it has none. */
function showInstead(): boolean {
  const page = document.querySelector('#no-support')?.textContent;
  if (page === undefined) return false;
  document.open();
  document.write(JSON.parse(page) as string);
  document.close();
  return true;
}

/**
 * Starts the game in the canvas of the page, with a bar while it loads, or says why it can't. If a
 * program runs the page, that program controls the game: see `docs/embedding.md`.
 */
export async function runPage({ project, files, fullscreen = false, ...options }: PageOptions): Promise<void> {
  const canvas = document.querySelector('canvas')!;
  const loading = document.querySelector('#loading');
  const progress = document.querySelector('progress');
  const message = document.querySelector<HTMLElement>('#message')!;
  const show = (text: string): void => {
    message.textContent = text;
    message.hidden = false;
  };
  let session: HostSession | null = null;
  try {
    const channel = await connectHost(window, location.href);
    if (channel !== null) session = new HostSession(channel, { resize: (width, height) => resizeCanvas(canvas, width, height) });
    const start = await session?.begin();
    const game = await startGame({
      debug: false,
      ...options,
      ...start,
      ...session?.listeners,
      canvas,
      project: files === undefined ? new URL(project, document.baseURI) : INSIDE + project,
      ...(files !== undefined && optionsFor(files)),
      onProgress: (done) => {
        if (progress !== null) progress.value = done;
        session?.listeners.onProgress(done);
      },
    });
    session?.attach(game);
    if (channel !== null) {
      channel.onClose = () => {
        game.pause();
        show('The program that runs this game has ended.');
      };
    }
    // A program that runs the page has its own window for that.
    if (fullscreen && session === null) addFullscreenButton(canvas);
    canvas.focus();
    // For the browser's console.
    Object.assign(window, { game });
  } catch (error) {
    console.error(error);
    session?.fail(error);
    if (error instanceof RendererUnavailableError && session === null && showInstead()) return;
    show(explain(error));
    // Most often a file didn't arrive. A program that runs the page decides this by itself.
    if (session === null) {
      const again = document.createElement('button');
      again.textContent = 'Try again';
      again.onclick = () => location.reload();
      message.append(again);
      again.focus();
    }
  }
  loading?.remove();
}
