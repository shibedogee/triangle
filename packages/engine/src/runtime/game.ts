import type { AudioPlayer, AudioSystem } from '../audio/types.ts';
import type { PhysicsWorld } from '../physics/types.ts';
import type { Renderer, RendererBackend } from '../render/types.ts';
import type { Assets } from './assets.ts';
import { bindAudio, unbindAudio } from './audio.ts';
import { CameraOperator } from './camera.ts';
import { DrawList } from './draw-list.ts';
import type { Project } from './files/project-file.ts';
import type { SceneFile } from './files/scene-file.ts';
import { type Clock, type FrameTiming, GameLoop, STEP } from './game-loop.ts';
import { bindInput, type InputState, unbindInput } from './input.ts';
import { type Node2D, stateOf } from './node.ts';
import { bindPhysics, unbindPhysics } from './physics.ts';
import { openScene, Scene } from './scene.ts';
import { SceneTree } from './scene-tree.ts';
import { ScriptErrors } from './script-errors.ts';

/** Of the last frame, except `fps`, which is an average. Times are in milliseconds. */
export interface GameStats {
  fps: number;
  /** All the work of the engine and the scripts, without what the browser and the GPU do. */
  frameMs: number;
  /** Hooks, contact listeners, and taking nodes to their bodies. */
  scriptsMs: number;
  physicsMs: number;
  renderMs: number;
  drawCalls: number;
  sprites: number;
  bodies: number;
}

export interface GameParts {
  readonly project: Project;
  readonly startScene: SceneFile;
  readonly renderer: Renderer;
  readonly world: PhysicsWorld<Node2D>;
  /** Makes another empty world, for a restart. */
  readonly createWorld: () => Promise<PhysicsWorld<Node2D>>;
  readonly audio: AudioSystem;
  readonly assets: Assets;
  readonly input: InputState;
  /** Reads devices that have no events. Called at the start of each frame. */
  readonly pollInput: () => void;
  readonly clock: Clock;
  readonly onError: (error: Error) => void;
  /** Called when the game ends, to stop listening to the page. */
  readonly disconnect: () => void;
}

/** A running game. It owns the renderer, the world, the sound and the assets that it was given. */
export class Game {
  readonly #parts: GameParts;
  readonly #errors: ScriptErrors;
  readonly #loop: GameLoop;
  readonly #camera: CameraOperator;
  readonly #drawList = new DrawList();
  readonly #stats: GameStats = {
    fps: 0,
    frameMs: 0,
    scriptsMs: 0,
    physicsMs: 0,
    renderMs: 0,
    drawCalls: 0,
    sprites: 0,
    bodies: 0,
  };
  #world: PhysicsWorld<Node2D>;
  #tree!: SceneTree;
  #scene!: Scene;
  #restarting: Promise<void> | null = null;
  /** True while scripts may be running, when nothing that they use can be taken away. */
  #busy = false;
  #state: 'alive' | 'ending' | 'destroyed' = 'alive';

  constructor(parts: GameParts) {
    this.#parts = parts;
    this.#world = parts.world;
    const { project, renderer, onError } = parts;
    const { width, height } = project.display;
    const { pixelsPerMeter } = project.world;
    this.#errors = new ScriptErrors(onError);
    this.#camera = new CameraOperator(width / pixelsPerMeter, height / pixelsPerMeter);
    this.#loop = new GameLoop(parts.clock, this.#frame, (error) => {
      parts.audio.pause();
      onError(new Error('The game has stopped because of an error', { cause: error }));
    });
    renderer.onLost = (reason) => {
      this.pause();
      onError(new Error(`The game has stopped because the browser took the GPU away: ${reason}`));
    };
    this.#open();
  }

  #open(): void {
    const { project, startScene, assets } = this.#parts;
    this.#bind();
    const context = { assets, project };
    this.#tree = new SceneTree(() => this.#scene, this.#world, this.#errors);
    this.#scene = new Scene(startScene.name, this.#tree, this.#world, context);
    this.#undisturbed(() => {
      openScene(this.#tree, startScene, project.startScene, context);
      this.#tree.removeDestroyed();
      this.#look(0, 0);
    });
  }

  /** Makes what scripts import, such as `Input`, mean this game. */
  #bind(): void {
    bindInput(this.#parts.input);
    bindPhysics(this.#world);
    bindAudio(this.#parts.audio);
  }

  /** Runs something that calls scripts. If they end the game, that waits until it is done. */
  #undisturbed(run: () => void): void {
    this.#busy = true;
    try {
      run();
    } finally {
      this.#busy = false;
      if (this.#state === 'ending') this.#end();
    }
  }

  readonly #frame = (timing: Readonly<FrameTiming>): void => {
    this.#undisturbed(() => {
      this.#simulateAndDraw(timing);
    });
  };

  #simulateAndDraw({ dt, steps, alpha }: Readonly<FrameTiming>): void {
    const { clock, input, pollInput } = this.#parts;
    const started = clock.now();
    this.#bind();
    pollInput();
    input.beginFrame();
    let physicsMs = 0;
    for (let step = 0; step < steps; step++) {
      input.beginStep();
      this.#tree.fixedUpdate(STEP);
      this.#world.step(STEP);
      physicsMs += this.#world.stats.stepMs;
      this.#tree.syncBodies();
      input.endStep();
    }
    this.#tree.update(dt);
    const simulated = clock.now();
    this.#look(dt, alpha);
    this.#parts.audio.update(this.#camera.view);
    this.#draw();
    const drawn = clock.now();

    const stats = this.#stats;
    stats.fps = this.#loop.fps;
    stats.frameMs = drawn - started;
    stats.physicsMs = physicsMs;
    stats.scriptsMs = Math.max(simulated - started - physicsMs, 0);
    stats.renderMs = drawn - simulated;
    stats.bodies = this.#world.stats.bodies;
  }

  /** Decides what the picture shows. */
  #look(dt: number, alpha: number): void {
    this.#camera.update(this.#tree.camera, dt, alpha);
    this.#drawList.collect(stateOf(this.#tree.root), alpha);
  }

  #draw(): void {
    const { renderer, project } = this.#parts;
    renderer.render(this.#drawList.sprites, this.#camera.view, project.display.background);
    this.#stats.drawCalls = renderer.stats.drawCalls;
    this.#stats.sprites = renderer.stats.sprites;
  }

  /** One object that changes with each frame. */
  get stats(): Readonly<GameStats> {
    return this.#stats;
  }

  /** The graphics API that draws the game. */
  get backend(): RendererBackend {
    return this.#parts.renderer.backend;
  }

  /** Another one after a restart. */
  get scene(): Scene {
    return this.#scene;
  }

  /** The mixer, for example for a page that has a button to mute the game. */
  get audio(): AudioPlayer {
    return this.#parts.audio;
  }

  get paused(): boolean {
    return !this.#loop.running;
  }

  /** Stops time and sound. The last picture stays. */
  pause(): void {
    this.#loop.stop();
    this.#parts.audio.pause();
  }

  /** Goes on where the game was paused, without the time and key presses in between. */
  resume(): void {
    if (this.#state !== 'alive' || !this.paused) return;
    this.#parts.input.forgetChanges();
    this.#parts.audio.resume();
    this.#loop.start();
  }

  /**
   * Runs one frame of a paused game, as if `seconds` had passed. At most 5 physics steps, which is
   * 1/12 s, fit in a frame.
   */
  advance(seconds: number): void {
    if (this.#state === 'alive') this.#loop.advance(seconds);
  }

  /**
   * Starts over with the first scene, in an empty physics world. A paused game stays paused. The
   * present scene goes on until the new world is there.
   */
  restart(): Promise<void> {
    this.#restarting ??= this.#restart().finally(() => {
      this.#restarting = null;
    });
    return this.#restarting;
  }

  async #restart(): Promise<void> {
    const world = await this.#parts.createWorld();
    // The game can end while it waits, and also by what the page does in answer to an error here.
    if (this.#state === 'alive') {
      this.#undisturbed(() => {
        this.#tree.close();
      });
    }
    if (this.#state !== 'alive') {
      world.destroy();
      return;
    }
    this.#parts.audio.stopAll();
    this.#world.destroy();
    this.#world = world;
    this.#errors.forget();
    this.#parts.input.forgetChanges();
    this.#loop.reset();
    this.#open();
  }

  /** Lets the page drive an input action. See `InputState.setVirtual`. */
  setVirtual(action: string, value: number): void {
    this.#parts.input.setVirtual(action, value);
  }

  /** Changes the size of the canvas's drawing buffer, in physical pixels, and draws again. */
  resize(width: number, height: number): void {
    if (this.#state !== 'alive') return;
    this.#parts.renderer.resize(width, height);
    // A canvas is empty after its size changed, and the next frame may come late or never.
    this.#draw();
  }

  /** The last picture: RGBA, top row first. */
  capture(): ReturnType<Renderer['capture']> {
    const { renderer, project } = this.#parts;
    return renderer.capture(
      this.#drawList.sprites,
      this.#camera.view,
      project.display.background,
    );
  }

  /** Ends the scene and frees everything. The game can't be used any more. */
  destroy(): void {
    if (this.#state !== 'alive') return;
    this.#state = 'ending';
    this.#loop.stop();
    if (!this.#busy) this.#end();
  }

  #end(): void {
    this.#state = 'destroyed';
    const { renderer, audio, assets, input, disconnect } = this.#parts;
    disconnect();
    this.#tree.close();
    unbindPhysics(this.#world);
    this.#world.destroy();
    unbindAudio(audio);
    audio.destroy();
    assets.destroy();
    renderer.onLost = null;
    renderer.destroy();
    unbindInput(input);
  }
}
