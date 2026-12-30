/** What a native game starts with, in place of `player.ts`. An export puts it and the game's scripts into one file. */
import './globals-first.ts';
import { type Box2D, loadBox2D } from '@triangle/box2d';
import { createAudio } from '../audio/index.ts';
import { createPhysicsWorld } from '../physics/index.ts';
import type { Game } from '../runtime/game.ts';
import { type GameOptions, launchGame } from '../runtime/launch.ts';
import { describe } from './globals.ts';
import { cutImage, decodeImage, decodeSound, fetchFile, finishJobs, GAME, type NativeBlob, type NativeImage, readGameFile } from './files.ts';
import { nativeWindow } from './page.ts';
import { NativeRenderer } from './renderer.ts';
import { NativeSaves, NativeSettings } from './saves.ts';
import { connectNative, takeEvent, takeGamepad } from './screen.ts';
import { beginSoundFrame, installSound } from './sound.ts';
import { NativeTextCanvas } from './textCanvas.ts';
import { cancelAnimationFrame, now, requestAnimationFrame, runFrames, runTimers } from './turns.ts';

export interface NativeOptions extends Pick<GameOptions, 'loadScript' | 'renderer' | 'debug' | 'pauseWhenHidden'> {
  /** The path of the project file. */
  readonly project: string;
}

/** Where an export puts the physics engine. */
const PHYSICS = 'triangle/box2d.wasm';
async function openPhysics(): Promise<Box2D> {
  const bytes = readGameFile(PHYSICS);
  if (bytes === null) throw new Error(`${PHYSICS} is missing in the game’s file`);
  return loadBox2D({ bytes, flavor: 'simd' });
}

/** The game can't go on. The runtime shows it to the player. */
const FATAL = 4;

installSound(decodeSound);
const settings = new NativeSettings();

globalThis.triangleFrame = (time) => {
  beginSoundFrame();
  finishJobs();
  runTimers();
  runFrames(time);
  settings.write();
};
globalThis.triangleEvent = takeEvent;
globalThis.triangleGamepad = takeGamepad;

/** Starts the game in the runtime's window. If it can't start, the player is told why. */
export async function startNative({ project, ...options }: NativeOptions): Promise<Game | null> {
  // The engine only looks at the size of the canvas.
  const canvas = { width: Math.max(nativeWindow.width, 1), height: Math.max(nativeWindow.height, 1) } as HTMLCanvasElement;
  try {
    return await launchGame(
      { ...options, canvas, project: new URL(project, GAME), onEnd: () => nativeClose() },
      {
        connectScreen: connectNative,
        clock: { now, requestFrame: requestAnimationFrame, cancelFrame: cancelAnimationFrame },
        pageUrl: GAME,
        fetch: fetchFile,
        decodeImage: (blob) => decodeImage((blob as unknown as NativeBlob).content),
        cutImage: async (picture, area) => cutImage(picture as NativeImage, area),
        loadFont: async (family, bytes) => {
          if (nativeAddFont(family, new Uint8Array(bytes)) === 0) throw new Error('The file is damaged or of another kind');
          return { family, remove: () => nativeRemoveFont(family) };
        },
        createCanvas: () => new NativeTextCanvas(),
        openSaves: () => new NativeSaves(),
        settings,
        createRenderer: async (_, __, quality) => new NativeRenderer(canvas, quality),
        createPhysicsWorld: (options) => createPhysicsWorld(options, openPhysics),
        createAudio,
        onStop: (reason) => nativeLog(FATAL, reason),
      },
    );
  } catch (error) {
    nativeLog(FATAL, describe(error));
    return null;
  }
}
