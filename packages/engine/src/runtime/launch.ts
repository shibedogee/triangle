import type { AudioOptions, AudioSystem } from '../audio/types.ts';
import type { PhysicsWorld, PhysicsWorldOptions } from '../physics/types.ts';
import type { Renderer, Quality, RendererPreference, TextureSource } from '../render/types.ts';
import { Assets, type AssetSources, fetchFile, fetchJson, type LoadScript, urlOf } from './assets.ts';
import { kindOf } from './files/files.ts';
import type { FittedPicture } from './aspect.ts';
import type { LogTarget } from './debug.ts';
import type { MessageListener } from './host.ts';
import { type ProjectFile, readProject } from './files/project-file.ts';
import { Game } from './game.ts';
import type { Clock } from './game-loop.ts';
import { InputState } from './input/input.ts';
import type { Node2D } from './node.ts';
import type { GameState } from './play-state.ts';
import type { ConnectScreen } from './screen.ts';
import { type SaveStore, type SettingStore, Storage } from './save.ts';

export interface GameOptions {
  /** Its CSS size decides how large the game is shown, with the game's aspect ratio kept. */
  readonly canvas: HTMLCanvasElement;
  /** The address of `project.triangle`, or what is in it. */
  readonly project: string | URL | ProjectFile;
  /** Returns the module of a script, by the path that scene files use. */
  readonly loadScript: LoadScript;
  /** Loads the files of the game, for one that isn't on a web server. Default the browser's `fetch`. */
  readonly fetch?: (url: string) => Promise<Response>;
  /** Told how far the loading is, from 0 to 1. */
  readonly onProgress?: (progress: number) => void;
  /** The folder of the game's files. By default that of the project file, or of the page. */
  readonly baseUrl?: string | URL;
  /** Used instead of the project's own setting. */
  readonly renderer?: RendererPreference;
  /**
   * Told of errors while the game runs. Those that scripts throw are a `ScriptError`, and the
   * same one is reported only once. By default they go to the console.
   */
  readonly onError?: (error: Error) => void;
  /**
   * Told why a sound can't be heard, such as one that the project doesn't list, while the game goes on without it. By
   * default that goes to the console.
   */
  readonly onWarning?: (warning: Error) => void;
  /** False in a release: `Debug` then does nothing. Default true. */
  readonly debug?: boolean;
  /** Told of what scripts write with `Debug`. By default it goes to the console. */
  readonly onLog?: LogTarget;
  /** Told of the messages that scripts send with `Host.send`. `game.send` is the way back. */
  readonly onMessage?: MessageListener;
  /** What `Game.state` begins with, also after a restart: anything that JSON can hold. */
  readonly state?: Readonly<GameState>;
  /** True shows the first picture and waits for `game.resume()`. */
  readonly paused?: boolean;
  /** Gives up a start that is still under way: nothing of the game runs, and `startGame` rejects with the signal's reason. */
  readonly signal?: AbortSignal;
  /**
   * Which keys are the game's: all of the `page`, which is the default, or those while its canvas has
   * the `focus`, for a game beside other things. The canvas needs a `tabindex` for that.
   */
  readonly keys?: 'page' | 'focus';
  /** False lets the game and its sound go on while nobody sees the page. Default true. */
  readonly pauseWhenHidden?: boolean;
  /** Told that the game has ended, after `game.destroy()`. */
  readonly onEnd?: () => void;
}

/** What the game needs of the browser, or of a native runtime, and of the other parts of the engine. */
export interface Platform {
  readonly connectScreen: ConnectScreen;
  readonly clock: Clock;
  /** The address of the page. */
  readonly pageUrl: string;
  readonly fetch: (url: string) => Promise<Response>;
  readonly decodeImage: (blob: Blob) => Promise<TextureSource>;
  readonly cutImage?: AssetSources['cutImage'];
  readonly loadFont: AssetSources['loadFont'];
  readonly createCanvas: AssetSources['createCanvas'];
  /** Where the game with this id keeps its saved games. */
  readonly openSaves: (id: string) => SaveStore;
  readonly settings: SettingStore;
  readonly createRenderer: (
    canvas: HTMLCanvasElement,
    preference: RendererPreference,
    quality: Quality,
  ) => Promise<Renderer>;
  readonly createPhysicsWorld: (options: PhysicsWorldOptions) => Promise<PhysicsWorld<Node2D>>;
  readonly createAudio: (options: AudioOptions) => Promise<AudioSystem>;
  /** Told why the game can't go on, after `onError`. */
  readonly onStop?: (reason: string) => void;
}

function folderUrl(url: string | URL, pageUrl: string): string {
  const folder = new URL(url, pageUrl);
  if (!folder.pathname.endsWith('/')) folder.pathname += '/';
  return folder.href;
}

function reportToConsole(error: Error): void {
  console.error(error);
}

const logToConsole: LogTarget = (level, values) => console[level](...values);

/** Loads a game and starts it. If anything fails, everything made until then is freed. */
export async function launchGame(options: GameOptions, platform: Platform): Promise<Game> {
  const { canvas, loadScript, onError = reportToConsole, signal } = options;
  const { clock, pageUrl, decodeImage } = platform;
  const fetch = options.fetch ?? platform.fetch;

  const fromFile = typeof options.project === 'string' || options.project instanceof URL;
  const projectUrl = fromFile ? new URL(options.project as string | URL, pageUrl).href : pageUrl;
  const projectName = fromFile ? fileNameOf(projectUrl) : undefined;
  const project = readProject(
    fromFile ? await fetchJson(fetch, projectUrl, fileNameOf(projectUrl)) : options.project,
    projectName,
  );
  const baseUrl =
    options.baseUrl === undefined
      ? new URL('.', projectUrl).href
      : folderUrl(options.baseUrl, pageUrl);
  const storage = new Storage(project.id, project.version, platform.openSaves(project.id), platform.settings);
  const input = new InputState(project.actions, {
    read: () => storage.getSetting('input'),
    write: (saved) => (saved === null ? storage.removeSetting('input') : storage.setSetting('input', saved)),
  });

  const { gravity, subSteps } = project.world;
  const createWorld = (): Promise<PhysicsWorld<Node2D>> =>
    platform.createPhysicsWorld({ gravity, subSteps });

  const cleanup: (() => void)[] = [];
  try {
    const renderer = await platform.createRenderer(
      canvas,
      options.renderer ?? project.rendering.renderer,
      project.rendering,
    );
    cleanup.push(() => renderer.destroy());
    signal?.throwIfAborted();
    const assets = new Assets(
      {
        ...{ fetch, decodeImage, cutImage: platform.cutImage, loadScript, loadFont: platform.loadFont, createCanvas: platform.createCanvas },
        // A sound that the project doesn't list is loaded with what uses it.
        loadSound: async (path) => (await openingAudio).load(path),
      },
      renderer,
      { baseUrl, filter: project.rendering.textureFilter, files: project.files, packed: project.packed },
    );
    cleanup.push(() => assets.destroy());

    const openingAudio = platform.createAudio({
      mixer: project.audio,
      loadFile: async (path) => (await fetchFile(fetch, urlOf(project.packed.get(path)?.file ?? path, baseUrl), path)).arrayBuffer(),
      secondsOf: (path) => project.packed.get(path)?.seconds,
      onWarning: options.onWarning,
    });
    const [worldResult, audioResult, filesResult] = await Promise.allSettled([
      createWorld(),
      openingAudio,
      Promise.all([
        assets.loadScene(project.startScene, options.onProgress),
        ['font', 'bitmapFont'].includes(kindOf(project.text.font)) ? assets.load([project.text.font]) : undefined,
      ]),
    ]);
    if (worldResult.status === 'fulfilled') cleanup.push(() => worldResult.value.destroy());
    if (audioResult.status === 'fulfilled') cleanup.push(() => audioResult.value.destroy());
    if (filesResult.status === 'rejected') throw filesResult.reason;
    if (worldResult.status === 'rejected') throw worldResult.reason;
    if (audioResult.status === 'rejected') throw audioResult.reason;
    // From here on nothing waits, and scripts begin to run.
    signal?.throwIfAborted();

    const { offset } = (storage.getSetting('sound') ?? {}) as { readonly offset?: unknown };
    if (typeof offset === 'number') audioResult.value.offset = offset;

    const { width, height } = project.display;
    /** Everything that needs the size of the picture has this one object. */
    const picture: { -readonly [K in keyof FittedPicture]: FittedPicture[K] } = { width, height };
    const screen = platform.connectScreen({ canvas, picture, rules: project.display, input, keys: options.keys ?? 'page' });
    const { page } = screen;
    cleanup.push(() => page.disconnect());
    cleanup.push(() => screen.disconnect());
    let running: Game | null = null;
    let buffer: readonly [width: number, height: number] = [canvas.width, canvas.height];
    screen.follow((width, height, size) => {
      if (running !== null) return running.resize(width, height, size);
      // Before the game begins, so that its scripts know the size of the picture from the start.
      buffer = [width, height];
      renderer.resize(width, height);
      Object.assign(picture, { fill: undefined }, size);
      page.measure();
    });
    const game = new Game({
      project,
      renderer,
      world: worldResult.value,
      createWorld,
      audio: audioResult.value,
      assets,
      input,
      pollInput: () => screen.poll(),
      page,
      picture,
      storage,
      clock,
      debug: options.debug ?? true,
      onLog: options.onLog ?? logToConsole,
      onError,
      pauseWhenHidden: options.pauseWhenHidden ?? true,
      ...{ onMessage: options.onMessage, state: options.state, onEnd: options.onEnd, onStop: platform.onStop },
      disconnect: () => screen.disconnect(),
    });
    // From here on the game frees the rest.
    cleanup.length = 0;
    cleanup.push(() => game.destroy());
    running = game;
    // Draws the first picture, also for a game that waits.
    game.resize(...buffer, picture);
    if (options.paused === true) game.pause();
    else game.resume();
    return game;
  } catch (error) {
    // The other way round, because the textures need the renderer.
    for (const free of cleanup.reverse()) free();
    throw error;
  }
}

function fileNameOf(url: string): string {
  return decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? '');
}
