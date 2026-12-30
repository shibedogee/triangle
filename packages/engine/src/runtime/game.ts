import type { AudioSystem } from '../audio/types.ts';
import type { Rect } from '../math.ts';
import type { PhysicsWorld } from '../physics/types.ts';
import type { CapturedPicture, Picture, Renderer, RendererBackend, Texture, View } from '../render/types.ts';
import { type FittedPicture, placeOnCanvas, sizeToShrink } from './aspect.ts';
import type { Assets, LoadScript } from './assets.ts';
import { worldBounds } from './bounds.ts';
import type { Camera } from './camera.ts';
import { DebugTools, type GameStats, type LogTarget } from './debug.ts';
import { DisplayState, type Page } from './display.ts';
import { DrawList } from './draw-list.ts';
import { EventHub } from './events.ts';
import type { Project } from './files/project-file.ts';
import { type Clock, type FrameTiming, GameLoop, STEP } from './game-loop.ts';
import { GraphicsState } from './graphics.ts';
import { HostMessages, type MessageListener } from './host.ts';
import type { InputState } from './input/input.ts';
import { planTextures } from './live-texture.ts';
import { type Node2D, type SceneNode, stateOf } from './node.ts';
import { type GameState, PlayState } from './play-state.ts';
import { PointerHandler } from './pointer-area.ts';
import { bind, type Services, unbind } from './running.ts';
import { replaceScripts } from './reload.ts';
import type { Storage } from './save.ts';
import type { Scene } from './scene.ts';
import { listDown } from './scene-tree.ts';
import { SceneStack } from './scenes.ts';
import { ScriptErrors } from './script-errors.ts';
import { type RegionEvent, SongList } from './song.ts';
import { GameTime } from './time.ts';
import { TweenList } from './tween.ts';
import { UiState } from './ui/interface.ts';

export type { GameStats } from './debug.ts';

export interface GameParts {
  readonly project: Project;
  readonly renderer: Renderer;
  readonly world: PhysicsWorld<Node2D>;
  /** Makes another empty world, for another scene. */
  readonly createWorld: () => Promise<PhysicsWorld<Node2D>>;
  readonly audio: AudioSystem;
  /** Has the first scene and what it uses. */
  readonly assets: Assets;
  readonly input: InputState;
  /** Reads devices that have no events. Called at the start of each frame. */
  readonly pollInput: () => void;
  readonly page: Page;
  /** How large the picture is, in pixels of the game's resolution. One object, which the game changes. */
  readonly picture: FittedPicture;
  readonly storage: Storage;
  readonly clock: Clock;
  /** Whether help lines and the like are shown, as they are not in a release. */
  readonly debug: boolean;
  readonly onLog: LogTarget;
  /** Whether the sound waits while nobody sees the page. The clock then makes no frames either. */
  readonly pauseWhenHidden: boolean;
  readonly onError: (error: Error) => void;
  /** Told of messages from the scripts. Undefined if nobody wants them. */
  readonly onMessage?: MessageListener | undefined;
  /** What `Game.state` begins with. */
  readonly state?: Readonly<GameState> | undefined;
  /** Called last, when everything is freed. */
  readonly onEnd?: (() => void) | undefined;
  /** Told why the game can't go on, after `onError`. */
  readonly onStop?: ((reason: string) => void) | undefined;
  /** Called when the game ends, to stop listening to the page. */
  readonly disconnect: () => void;
}

/** A running game. It owns the renderer, the world, the sound and the assets that it was given. */
export class Game {
  readonly #parts: GameParts;
  readonly #services: Services;
  readonly #loop: GameLoop;
  readonly #pointers = new PointerHandler();
  #picture = 0;
  #shown: Picture;
  /** How far between two physics steps the last picture was. */
  #alpha = 0;
  /** Seconds since the start, without those in which the page had paused the game. */
  #now = 0;
  /** The cameras whose textures are drawn with the next picture. */
  #drawing: readonly Camera[] = [];
  /** True while scripts may be running, when nothing that they use can be taken away. */
  #busy = false;
  #state: 'alive' | 'ending' | 'destroyed' = 'alive';

  constructor(parts: GameParts) {
    this.#parts = parts;
    const { project, renderer, audio, assets, input, storage, page, onError } = parts;
    const graphics = new GraphicsState(project, renderer, {
      screenshot: () => this.#screenshot(),
      capture: (node, area) => this.#capture(node, area),
    });
    this.#shown = { views: [], background: graphics.background };
    const errors = new ScriptErrors(onError);
    const time = new GameTime(() => parts.clock.now());
    input.now = () => parts.clock.now();
    const play = new PlayState(project.name, project.version, parts.state);
    const context = { assets, project, picture: parts.picture, layers: graphics.layers };
    const scenes = new SceneStack(project.startScene, context, errors, {
      isAlive: () => this.#state === 'alive',
      isMoving: () => this.#loop.running,
      createWorld: parts.createWorld,
      undisturbed: (run) => this.#undisturbed(run),
      restarted: () => this.#startOver(),
    });
    const display = new DisplayState(parts.picture, page);
    this.#services = {
      ...{ project, assets, audio, errors, graphics, input, play, scenes, storage, time },
      debug: new DebugTools(parts.debug, parts.onLog),
      display,
      events: new EventHub(),
      host: new HostMessages(parts.onMessage, onError),
      songs: new SongList(),
      tweens: new TweenList(),
      ui: new UiState(display, input, project.rendering.snapToPixels),
    };
    this.#loop = new GameLoop(
      parts.clock,
      this.#frame,
      (error) => {
        audio.pause();
        const reason = 'The game has stopped because of an error';
        onError(new Error(reason, { cause: error }));
        parts.onStop?.(reason);
      },
      (real) => (play.paused ? 0 : time.takeSpeed(real)),
      project.display.frameRate,
    );
    renderer.onLost = (reason) => {
      this.pause();
      const message = `The game has stopped because it lost the GPU: ${reason}`;
      onError(new Error(message));
      parts.onStop?.(message);
    };
    page.onChange = () => this.#pageChanged();
    input.toWorld = (x, y) => scenes.main.camera.toWorld(x, y);
    scenes.begin(parts.world);
    this.#undisturbed(() => this.#look(0, 0));
  }

  /** Runs something that calls scripts. If they end the game, that waits until it is done. */
  #undisturbed(run: () => void): void {
    const wasBusy = this.#busy;
    this.#busy = true;
    // Makes what scripts import, such as `Input`, mean this game.
    bind(this.#services);
    try {
      run();
    } finally {
      this.#busy = wasBusy;
      if (this.#state === 'ending' && !wasBusy) this.#end();
    }
  }

  readonly #frame = (timing: Readonly<FrameTiming>): void => {
    this.#undisturbed(() => {
      this.#simulateAndDraw(timing);
    });
  };

  #simulateAndDraw({ at, dt, real, steps, alpha }: Readonly<FrameTiming>): void {
    const { clock, pollInput } = this.#parts;
    const { input, time, tweens, play, scenes, songs, audio, events, debug, ui } = this.#services;
    const started = clock.now();
    this.#now += real;
    debug.beginFrame();
    pollInput();
    input.beginFrame(real);
    const beforeSound = clock.now();
    audio.beginFrame(at);
    const passed = audio.passed();
    let audioMs = clock.now() - beforeSound;
    for (const { event, sound, ...region } of passed) events.emit(event, { ...region, sound: songs.playerOf(sound) } satisfies RegionEvent);
    songs.update();
    ui.update(scenes.stages.map(({ tree }) => tree), real);
    this.#pointers.update(scenes.stages, input.pointers, play.paused, input.isCovered);
    let physicsMs = 0;
    time.delta = STEP;
    for (let step = 0; step < steps; step++) {
      input.beginStep();
      for (const { tree, world } of scenes.stages) {
        if (world.paused) continue;
        tree.fixedUpdate(STEP);
        world.step(STEP);
        physicsMs += world.stats.stepMs;
        tree.syncBodies();
      }
      input.endStep();
    }
    const frame = { play: dt, real, paused: play.paused };
    time.fps = this.#loop.fps;
    time.advance(frame);
    tweens.advance(frame);
    for (const { tree } of scenes.stages) tree.update(frame);
    scenes.curtain.advance(real);
    const simulated = clock.now();
    this.#look(play.paused ? 0 : dt, alpha);
    const looked = clock.now();
    audio.update(scenes.main.camera.lookAt);
    const placed = clock.now();
    this.#draw();
    this.#parts.page.cursor = ui.cursor ?? this.#pointers.cursor ?? input.cursor;
    const drawn = clock.now();

    const { stats } = debug;
    stats.fps = this.#loop.fps;
    stats.frameMs = drawn - started;
    stats.physicsMs = physicsMs;
    stats.scriptsMs = Math.max(simulated - started - physicsMs - audioMs, 0);
    audioMs += placed - looked;
    stats.audioMs = audioMs;
    stats.renderMs = drawn - simulated - (placed - looked);
    stats.bodies = scenes.stages.reduce((sum, { world }) => sum + world.stats.bodies, 0);
    stats.contacts = scenes.stages.reduce((sum, { world }) => sum + world.stats.contacts, 0);
    stats.voices = audio.sounding.length;
  }

  /** Decides what the picture shows. */
  #look(dt: number, alpha: number): void {
    const { scenes, graphics, debug, display, time, ui } = this.#services;
    this.#picture += 1;
    this.#alpha = alpha;
    const { canvas } = this.#parts.renderer;
    const area = placeOnCanvas(canvas, this.#parts.picture);
    const resolution = sizeToShrink(area ?? canvas, display);
    const density = (resolution ?? area ?? canvas).width / display.width;
    const views: View[] = [];
    ui.begin();
    for (const stage of scenes.stages) {
      stage.look(this.#picture, dt, alpha, density);
      views.push(...stage.views);
      const help = stage === scenes.main ? debug.view(stage, time.now, density) : null;
      if (help !== null) views.push(help);
      views.push(...ui.views(stage.tree, density));
    }
    const { effects } = scenes.curtain;
    const cameras = scenes.stages.flatMap(({ liveCameras }) => liveCameras);
    const { textures, drawn } = planTextures(cameras, { views, effects, background: graphics.background }, this.#now);
    if (textures.length > 0) for (const stage of scenes.stages) stage.putBack();
    this.#drawing = drawn;
    this.#shown = { textures, views, area, resolution, background: graphics.background, effects, time: time.now };
  }

  #draw(): void {
    const { renderer } = this.#parts;
    const { stats } = this.#services.debug;
    renderer.render(this.#shown);
    for (const camera of this.#drawing) camera.drewTexture(this.#now);
    this.#drawing = [];
    stats.drawCalls = renderer.stats.drawCalls;
    stats.sprites = renderer.stats.sprites;
  }

  /** One object that changes with each frame. */
  get stats(): Readonly<GameStats> {
    return this.#services.debug.stats;
  }

  /** The name from the project settings. */
  get name(): string {
    return this.#parts.project.name;
  }

  /** The version from the project settings. */
  get version(): string {
    return this.#parts.project.version;
  }

  /** The graphics API that draws the game. */
  get backend(): RendererBackend {
    return this.#parts.renderer.backend;
  }

  /** The scene that is running. It is another one after a restart or a change of scene. */
  get scene(): Scene {
    return this.#services.scenes.current;
  }

  /** The mixer, for example for a page that has a button to mute the game. */
  get audio(): AudioSystem {
    return this.#parts.audio;
  }

  /** What `Debug.watch` shows, the times that `Debug.measure` took, and the prefabs that were used first in the last frame, for the editor. */
  get debug(): Pick<DebugTools, 'watched' | 'measured' | 'firsts' | 'frames' | 'showColliders' | 'showNavigation'> {
    return this.#services.debug;
  }

  /** Bytes of what the game holds, as far as the engine knows: pictures for the graphics card, and sounds that are ready to play. */
  get memory(): { readonly textures: number; readonly sounds: number } {
    const { renderer, audio } = this.#parts;
    return { textures: renderer.textureBytes, sounds: audio.bufferBytes };
  }

  /** How many children a node had when its scene began, for the editor. Null if the node came later. */
  childrenAtStart(node: SceneNode): number | null {
    for (const { begun } of this.#services.scenes.stages) {
      const count = begun.get(node);
      if (count !== undefined) return count;
    }
    return null;
  }

  /** Whether the page has paused the game. Scripts pause it in a way of their own. */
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
    if (this.#parts.page.visible || !this.#parts.pauseWhenHidden) this.#parts.audio.resume();
    this.#loop.start();
  }

  /** The browser makes no frames for a page that nobody sees, so the sound has to wait too. */
  #pageChanged(): void {
    if (this.#state !== 'alive') return;
    const { audio, page, pauseWhenHidden } = this.#parts;
    if (!page.visible && pauseWhenHidden) audio.pause();
    else if (!this.paused) audio.resume();
    this.#undisturbed(() => this.#services.display.refresh());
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
    return this.#services.scenes.restart();
  }

  #startOver(): void {
    const { audio, errors, input, play, songs, time, tweens, events, host, ui } = this.#services;
    audio.stopAll();
    // Nobody is told that these have ended.
    audio.passed();
    songs.clear();
    ui.reset();
    errors.forget();
    input.forgetChanges();
    play.reset();
    time.reset();
    tweens.reset();
    events.clear();
    host.clear();
    this.#loop.reset();
  }

  /**
   * Goes on with new code for all scripts, which `loadScript` returns by path. The nodes keep what
   * the game has changed in the fields of their scripts, and `onHotReload` is called on them. If a
   * script can't be loaded, the old ones go on and this fails.
   */
  async reloadScripts(loadScript: LoadScript): Promise<void> {
    const { assets } = this.#parts;
    await assets.replaceScripts(loadScript);
    if (this.#state !== 'alive') return;
    const states = this.#services.scenes.stages.flatMap(({ tree }) => listDown(stateOf(tree.root)));
    // Errors of the old code say nothing about the new one.
    this.#services.errors.forget();
    this.#undisturbed(() => {
      replaceScripts(states, (path) => assets.script(path));
      for (const { tree } of this.#services.scenes.stages) tree.reloaded();
    });
  }

  /** Sends a message to the scripts, which hear it with `Host.on(name, …)`. `data` is what JSON can hold. */
  send(name: string, data?: unknown): void {
    if (this.#state !== 'alive') return;
    this.#undisturbed(() => this.#services.host.receive(name, data));
  }

  /** What the scripts keep in `Game.state`. The page can read and change it at any time. */
  get state(): GameState {
    return this.#services.play.values;
  }

  /** Lets the page drive an input action. See `InputState.setVirtual`. */
  setVirtual(action: string, value: number): void {
    this.#parts.input.setVirtual(action, value);
  }

  /**
   * Changes the size of the canvas's drawing buffer, in physical pixels, and draws again. `picture` is
   * how large the picture is from now on, in pixels of the game's resolution.
   */
  resize(width: number, height: number, picture: FittedPicture): void {
    if (this.#state !== 'alive') return;
    this.#parts.renderer.resize(width, height);
    this.#undisturbed(() => {
      const { display } = this.#services;
      if (!display.resize(picture)) return;
      // Once so that the cameras know it before scripts ask them, and once with what the scripts have changed.
      this.#look(0, this.#alpha);
      display.resized.emit();
      this.#look(0, this.#alpha);
    });
    if (this.#state !== 'alive') return;
    // A canvas is empty after its size changed, and the next frame may come late or never.
    this.#draw();
  }

  /** The last picture: RGBA, top row first. */
  capture(): Promise<CapturedPicture> {
    return this.#parts.renderer.capture(this.#shown);
  }

  async #screenshot(): Promise<Blob> {
    const { width, height, data } = await this.capture();
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data.buffer), width, height), 0, 0);
    return canvas.convertToBlob({ type: 'image/png' });
  }

  async #capture(node: Node2D, area: Rect | undefined): Promise<Texture> {
    const { project, renderer, assets } = this.#parts;
    const state = stateOf(node);
    const region = area ?? worldBounds(state, true);
    if (region === null || region.width <= 0 || region.height <= 0) {
      throw new Error(`"${node.name}" shows nothing that could be captured`);
    }
    const x = region.x + region.width / 2;
    const y = region.y + region.height / 2;
    const { width, height } = region;
    const { pixelsPerMeter } = project.world;
    const list = new DrawList();
    list.collect(state, 1, { x, y, width, height, sharpness: pixelsPerMeter, layers: null });
    const view: View = { camera: { x, y, width, height, rotation: 0 }, items: list.items };
    const pixels = await renderer.capture(
      { views: [view], background: 0 },
      {
        width: Math.max(Math.round(width * pixelsPerMeter), 1),
        height: Math.max(Math.round(height * pixelsPerMeter), 1),
        transparent: true,
      },
    );
    return assets.createTexture(pixels);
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
    const { renderer, audio, assets, page, disconnect } = this.#parts;
    disconnect();
    bind(this.#services);
    this.#services.scenes.end();
    this.#services.ui.reset();
    unbind(this.#services);
    audio.destroy();
    assets.destroy();
    page.onChange = null;
    page.disconnect();
    renderer.onLost = null;
    renderer.destroy();
    this.#parts.onEnd?.();
  }
}
