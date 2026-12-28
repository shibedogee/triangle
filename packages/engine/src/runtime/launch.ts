import type { AudioOptions, AudioSystem } from '../audio/types.ts';
import type { PhysicsWorld, PhysicsWorldOptions } from '../physics/types.ts';
import type { Renderer, RendererPreference, TextureSource } from '../render/types.ts';
import { Assets, fetchFile, fetchJson, type LoadScript, urlOf } from './assets.ts';
import { followCanvasSize, type SizeWindow } from './canvas-size.ts';
import { connectInput, type InputWindow } from './dom-input.ts';
import { type ProjectFile, readProject } from './files/project-file.ts';
import { readScene } from './files/scene-file.ts';
import { Game } from './game.ts';
import type { Clock } from './game-loop.ts';
import { InputState, unbindInput } from './input.ts';
import type { Node2D } from './node.ts';

export interface GameOptions {
  /** Its CSS size decides how large the game is shown, with the game's aspect ratio kept. */
  readonly canvas: HTMLCanvasElement;
  /** The address of `project.triangle`, or what is in it. */
  readonly project: string | URL | ProjectFile;
  /** Returns the module of a script, by the path that scene files use. */
  readonly loadScript: LoadScript;
  /** The folder of the game's files. By default that of the project file, or of the page. */
  readonly baseUrl?: string | URL;
  /** Used instead of the project's own setting. */
  readonly renderer?: RendererPreference;
  /**
   * Told of errors while the game runs. Those that scripts throw are a `ScriptError`, and the
   * same one is reported only once. By default they go to the console.
   */
  readonly onError?: (error: Error) => void;
}

/** What the game needs of the browser and of the other parts of the engine. */
export interface Platform {
  readonly window: InputWindow & SizeWindow;
  readonly clock: Clock;
  /** The address of the page. */
  readonly pageUrl: string;
  readonly fetch: (url: string) => Promise<Response>;
  readonly decodeImage: (blob: Blob) => Promise<TextureSource>;
  readonly createRenderer: (
    canvas: HTMLCanvasElement,
    preference: RendererPreference,
  ) => Promise<Renderer>;
  readonly createPhysicsWorld: (options: PhysicsWorldOptions) => Promise<PhysicsWorld<Node2D>>;
  readonly createAudio: (options: AudioOptions) => Promise<AudioSystem>;
}

function folderUrl(url: string | URL, pageUrl: string): string {
  const folder = new URL(url, pageUrl);
  if (!folder.pathname.endsWith('/')) folder.pathname += '/';
  return folder.href;
}

function reportToConsole(error: Error): void {
  console.error(error);
}

/** Loads a game and starts it. If anything fails, everything made until then is freed. */
export async function launchGame(options: GameOptions, platform: Platform): Promise<Game> {
  const { canvas, loadScript, onError = reportToConsole } = options;
  const { window, clock, pageUrl, fetch, decodeImage } = platform;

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
  const startScene = readScene(
    await fetchJson(fetch, urlOf(project.startScene, baseUrl), project.startScene),
    project.startScene,
  );
  const input = new InputState(project.actions);

  const { gravity, subSteps } = project.world;
  const createWorld = (): Promise<PhysicsWorld<Node2D>> =>
    platform.createPhysicsWorld({ gravity, subSteps });

  const cleanup: (() => void)[] = [];
  try {
    const renderer = await platform.createRenderer(
      canvas,
      options.renderer ?? project.rendering.renderer,
    );
    cleanup.push(() => renderer.destroy());
    const assets = new Assets(
      { fetch, decodeImage, loadScript },
      baseUrl,
      renderer,
      project.rendering.textureFilter,
    );
    cleanup.push(() => assets.destroy());

    const [worldResult, audioResult, filesResult] = await Promise.allSettled([
      createWorld(),
      platform.createAudio({
        mixer: project.audio,
        loadFile: async (path) =>
          (await fetchFile(fetch, urlOf(path, baseUrl), path)).arrayBuffer(),
      }),
      assets.loadFor(startScene.nodes, `${project.startScene}: nodes`),
    ]);
    if (worldResult.status === 'fulfilled') cleanup.push(() => worldResult.value.destroy());
    if (audioResult.status === 'fulfilled') cleanup.push(() => audioResult.value.destroy());
    if (filesResult.status === 'rejected') throw filesResult.reason;
    if (worldResult.status === 'rejected') throw worldResult.reason;
    if (audioResult.status === 'rejected') throw audioResult.reason;

    const connection = connectInput(input, window);
    cleanup.push(() => {
      connection.disconnect();
      unbindInput(input);
    });
    let stopFollowing = (): void => {};
    const game = new Game({
      project,
      startScene,
      renderer,
      world: worldResult.value,
      createWorld,
      audio: audioResult.value,
      assets,
      input,
      pollInput: () => connection.poll(),
      clock,
      onError,
      disconnect: () => {
        connection.disconnect();
        stopFollowing();
      },
    });
    // From here on the game frees the rest.
    cleanup.length = 0;
    cleanup.push(() => game.destroy());
    stopFollowing = followCanvasSize(canvas, project.display, window, (width, height) => {
      game.resize(width, height);
    });
    game.resume();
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
