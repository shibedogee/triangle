/** What a page that runs a game imports, as `triangle/player`. */
import { createAudio } from './audio/index.ts';
import { createPhysicsWorld } from './physics/index.ts';
import { createRenderer } from './render/index.ts';
import { connectBrowser } from './runtime/browser-screen.ts';
import type { Game } from './runtime/game.ts';
import { type GameOptions, launchGame } from './runtime/launch.ts';
import { createSteadyClock } from './runtime/steady-clock.ts';
import { IndexedDbSaves, MemorySettings, type SettingStore } from './runtime/save.ts';

export type { AudioPlayer, Bus } from './audio/types.ts';
export type { PhysicsStats } from './physics/types.ts';
export { RendererUnavailableError } from './render/types.ts';
export type { RendererBackend, RendererPreference } from './render/types.ts';
export { LoadError, NameError } from './errors.ts';
export { FileError } from './runtime/files/check.ts';
export type * from './runtime/files/project-file.ts';
export type * from './runtime/files/scene-file.ts';
export type { Game, GameStats } from './runtime/game.ts';
export type { GameOptions } from './runtime/launch.ts';
export { type HookName, ScriptError } from './runtime/script-errors.ts';

/** Loads a game into a canvas and starts it. If it fails, nothing of it is left behind. */
export function startGame(options: GameOptions): Promise<Game> {
  return launchGame(options, {
    connectScreen: connectBrowser(window),
    clock: options.pauseWhenHidden === false ? createSteadyClock() : {
      now: () => performance.now(),
      requestFrame: (callback) => requestAnimationFrame(callback),
      cancelFrame: (request) => cancelAnimationFrame(request),
    },
    pageUrl: document.baseURI,
    fetch: (url) => fetch(url),
    // The renderer wants the pixels as they are in the file.
    decodeImage: (blob) =>
      createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }),
    cutImage: (picture, area) =>
      createImageBitmap(picture as ImageBitmap, ...area, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }),
    loadFont: async (family, bytes) => {
      const font = await new FontFace(family, bytes).load();
      document.fonts.add(font);
      return { family, remove: () => document.fonts.delete(font) };
    },
    createCanvas: () => new OffscreenCanvas(1, 1),
    openSaves: (game) => new IndexedDbSaves(game, indexedDB),
    settings: openSettings(),
    createRenderer,
    createPhysicsWorld,
    createAudio,
  });
}

/** Some pages and browsers refuse to keep anything. Then the settings last as long as the page. */
function openSettings(): SettingStore {
  try {
    return localStorage;
  } catch {
    return new MemorySettings();
  }
}
