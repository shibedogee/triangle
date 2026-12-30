import { MixerBus, MixerMaster } from '../../src/audio/bus.ts';
import { Playhead, type Section, type Step } from '../../src/audio/playhead.ts';
import { findRegion } from '../../src/audio/regions.ts';
import type { AudioSystem, Bus, LeaveOptions, MixerDef, PlayOptions, RegionPassed, RegionSpan, SoundPlace, SyncedOptions, SyncedTrackDef, SyncedTracks, Voice } from '../../src/audio/types.ts';
import type { PhysicsWorldOptions } from '../../src/physics/types.ts';
import type {
  CameraView,
  Picture,
  Renderer,
  RendererPreference,
  RenderStats,
  SpriteDraw,
  Texture,
  TextureOptions,
  TextureSource,
} from '../../src/render/types.ts';
import type { ProjectFile } from '../../src/runtime/files/project-file.ts';
import type { NodeDef, SceneFile } from '../../src/runtime/files/scene-file.ts';
import type { Game } from '../../src/runtime/game.ts';
import type { Clock } from '../../src/runtime/game-loop.ts';
import type { GamepadState } from '../../src/runtime/input/gamepad.ts';
import { connectBrowser } from '../../src/runtime/browser-screen.ts';
import { type GameOptions, launchGame, type Platform } from '../../src/runtime/launch.ts';
import type { Node2D } from '../../src/runtime/node.ts';
import { MemorySaves, MemorySettings } from '../../src/runtime/save.ts';
import { FakeWorld } from './fake-physics.ts';

export const STEP = 1 / 60;

export class FakeTexture implements Texture {
  destroyed = false;
  readonly source: TextureSource;
  readonly options: TextureOptions | undefined;

  constructor(source: TextureSource, options: TextureOptions | undefined) {
    this.source = source;
    this.options = options;
  }

  get width(): number {
    return this.source.width;
  }

  get height(): number {
    return this.source.height;
  }

  destroy(): void {
    this.destroyed = true;
  }
}

/** Keeps a copy of what each frame showed. */
export class FakeRenderer implements Renderer {
  readonly backend: 'webgpu' | 'webgl2';
  readonly canvas: HTMLCanvasElement;
  readonly stats: RenderStats = { drawCalls: 0, sprites: 0 };
  readonly textureBytes = 0;
  readonly textures: FakeTexture[] = [];
  /** What cameras draw on. */
  readonly targets: FakeTexture[] = [];
  readonly frames: { sprites: SpriteDraw[]; camera: CameraView; background: number }[] = [];
  onLost: ((reason: string) => void) | null = null;
  size: [number, number] = [0, 0];
  destroyed = false;
  /** The very objects of the last frame, to see if they are used again. */
  lastSprites: readonly SpriteDraw[] = [];
  lastPicture: Picture | null = null;

  constructor(canvas: HTMLCanvasElement, preference: RendererPreference) {
    this.canvas = canvas;
    this.backend = preference === 'webgl2' ? 'webgl2' : 'webgpu';
  }

  createTexture(source: TextureSource, options?: TextureOptions): Texture {
    const texture = new FakeTexture(source, options);
    this.textures.push(texture);
    return texture;
  }

  createTarget(width: number, height: number, options?: TextureOptions): Texture {
    const target = new FakeTexture({ width, height, data: new Uint8Array(0) }, options);
    this.targets.push(target);
    return target;
  }

  resize(width: number, height: number): void {
    this.size = [width, height];
    Object.assign(this.canvas, { width, height });
  }

  supports(): boolean {
    return true;
  }

  render(picture: Picture): void {
    if (this.destroyed) throw new Error('This renderer has been destroyed');
    this.lastPicture = picture;
    const { views, background } = picture;
    const { camera } = views[0]!;
    // Tests look at the images in the world of the scene. Whole pictures are tested in a browser.
    const items = views[0]!.items;
    const sprites = items.filter((item): item is SpriteDraw => 'texture' in item);
    this.lastSprites = items as readonly SpriteDraw[];
    this.frames.push({
      sprites: sprites.map((sprite) => ({ ...sprite })),
      camera: { ...camera },
      background,
    });
    this.stats.sprites = sprites.length;
    this.stats.drawCalls = sprites.length > 0 ? 1 : 0;
  }

  async capture({ views }: Picture) {
    const [width, height] = this.size;
    return { width, height, data: new Uint8Array(views.length) };
  }

  destroy(): void {
    this.destroyed = true;
  }

  get lastFrame() {
    const frame = this.frames.at(-1);
    if (frame === undefined) throw new Error('Nothing was drawn');
    return frame;
  }
}

export class FakeClock implements Clock {
  time = 0;
  readonly #callbacks = new Map<number, (time: number) => void>();
  #lastRequest = 0;

  now(): number {
    return this.time;
  }

  requestFrame(callback: (time: number) => void): number {
    this.#lastRequest += 1;
    this.#callbacks.set(this.#lastRequest, callback);
    return this.#lastRequest;
  }

  cancelFrame(request: number): void {
    this.#callbacks.delete(request);
  }

  get waiting(): number {
    return this.#callbacks.size;
  }

  /** Lets time pass and shows a frame. */
  tick(milliseconds: number): void {
    this.time += milliseconds;
    const callbacks = [...this.#callbacks.values()];
    this.#callbacks.clear();
    for (const callback of callbacks) callback(this.time);
  }
}

class FakeDocument extends EventTarget {
  hidden = false;
  focused = true;

  hasFocus(): boolean {
    return this.focused;
  }
}

/** Tells its callback the size when the canvas is resized with `FakeCanvas.show`. */
class FakeResizeObserver {
  static supportsPixels = true;
  readonly #callback: ResizeObserverCallback;
  #canvas: FakeCanvas | null = null;
  #inPixels = false;

  constructor(callback: ResizeObserverCallback) {
    this.#callback = callback;
  }

  observe(canvas: FakeCanvas, options?: ResizeObserverOptions): void {
    this.#inPixels = options?.box === 'device-pixel-content-box';
    if (this.#inPixels && !FakeResizeObserver.supportsPixels) throw new TypeError('Unknown box');
    this.#canvas = canvas;
    canvas.observers.add(this);
  }

  disconnect(): void {
    this.#canvas?.observers.delete(this);
  }

  notify(ratio: number): void {
    const { clientWidth = 0, clientHeight = 0 } = this.#canvas ?? {};
    const size = { inlineSize: clientWidth * ratio, blockSize: clientHeight * ratio };
    const entry = this.#inPixels ? { devicePixelContentBoxSize: [size] } : {};
    this.#callback([entry as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
  }
}

export class FakeWindow extends EventTarget {
  readonly document = new FakeDocument();
  readonly pads: (GamepadState | null)[] = [];
  readonly navigator = { getGamepads: () => this.pads };
  readonly ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
  devicePixelRatio = 1;

  setObservesPixels(on: boolean): void {
    FakeResizeObserver.supportsPixels = on;
  }

  key(type: 'keydown' | 'keyup', code: string, more: object = {}): Event {
    const event = new Event(type, { cancelable: true });
    Object.assign(event, { code, repeat: false, ctrlKey: false, metaKey: false, altKey: false });
    for (const [name, value] of Object.entries(more)) {
      Object.defineProperty(event, name, { value, configurable: true });
    }
    // Dispatching sets the target to this window, so a target that a test gave is put back.
    if ('target' in more) {
      const { target } = more;
      this.addEventListener(
        type,
        (seen) => Object.defineProperty(seen, 'target', { value: target }),
        { once: true, capture: true },
      );
    }
    this.dispatchEvent(event);
    return event;
  }
}

/** Writes with letters that are half as wide as they are high, and remembers what it wrote. */
export class FakeTextCanvas {
  width = 1;
  height = 1;
  readonly written: string[] = [];
  readonly #context = {
    font: '10px x',
    measureText: (text: string) => {
      const size = Number.parseFloat(this.#context.font);
      return { width: text.length * size * 0.5, fontBoundingBoxAscent: size * 0.9, fontBoundingBoxDescent: size * 0.3 };
    },
    fillText: (text: string) => this.written.push(text),
    strokeText: (text: string) => this.written.push(`outline ${text}`),
    getImageData: (_x: number, _y: number, width: number, height: number) => ({ width, height, data: new Uint8Array(0) }),
  };

  getContext(): OffscreenCanvasRenderingContext2D {
    return this.#context as unknown as OffscreenCanvasRenderingContext2D;
  }
}

/** A canvas whose CSS size is given, or follows its buffer as one without CSS does. */
export class FakeCanvas extends EventTarget {
  readonly style: Record<string, string> = {};
  readonly observers = new Set<FakeResizeObserver>();
  width = 300;
  height = 150;
  css: { width: number; height: number } | null = { width: 1280, height: 720 };

  get clientWidth(): number {
    return this.css?.width ?? (Number.parseInt(this.style.width ?? '', 10) || this.width);
  }

  get clientHeight(): number {
    if (this.css !== null) return this.css.height;
    const [width = 1, height = 1] = (this.style.aspectRatio ?? '').split('/').map(Number);
    return (this.clientWidth * height) / width;
  }

  getBoundingClientRect() {
    return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
  }

  setPointerCapture(): void {}

  /** `buttons` is as in `PointerEvent`: 1 is the left one, 2 the right one. */
  pointer(type: 'down' | 'move' | 'up' | 'cancel' | 'leave', x: number, y: number, buttons = 0, more: object = {}): void {
    const event = new Event(`pointer${type}`, { cancelable: true });
    for (const [name, value] of Object.entries({ pointerId: 1, pointerType: 'mouse', clientX: x, clientY: y, buttons, ...more })) {
      Object.defineProperty(event, name, { value });
    }
    this.dispatchEvent(event);
  }

  show(width: number, height: number, ratio = 1): void {
    this.css = { width, height };
    for (const observer of this.observers) observer.notify(ratio);
  }
}

/** A sound as the game asked for it. */
export interface FakeVoice extends Voice {
  readonly options: PlayOptions;
  playing: boolean;
}

/** Tracks that are where the test says. The clock of the sound is 1 s ahead of what is heard. */
export class FakeTracks implements SyncedTracks {
  readonly tracks: SyncedTracks['tracks'];
  readonly options: SyncedOptions;
  readonly loaded = Promise.resolve();
  readonly finished = Promise.resolve();
  readonly #audio: FakeAudio;
  readonly #head = new Playhead();
  readonly duration = 8;
  playing = true;
  speed = 1;
  volume = 1;
  #paused = false;

  constructor(audio: FakeAudio, tracks: SyncedTracks['tracks'], options: SyncedOptions) {
    this.#audio = audio;
    this.tracks = tracks;
    this.options = options;
    const section = this.#find(options.region ?? { from: 0, to: this.duration });
    this.#head.jump(audio.heard, 1, { place: section.from - (options.delay ?? 0), section, repeats: options.loop ?? false, first: section.from });
  }

  #find(region: string | RegionSpan): Section {
    return findRegion(region, this.tracks.map(({ clip }) => clip), { clips: this.#audio.clips, buses: {} });
  }

  get time(): number {
    return this.placeAt(this.#audio.heard);
  }

  set time(time: number) {
    this.#head.jump(this.#audio.heard, this.#paused ? 0 : 1, { ...this.#head.stateAt(this.#audio.heard), place: time });
  }

  get paused(): boolean {
    return this.#paused;
  }

  set paused(paused: boolean) {
    this.#paused = paused;
    this.time = this.time;
  }

  get loop(): boolean {
    return this.#head.stateAt(this.#audio.heard).repeats;
  }

  set loop(loop: boolean) {
    this.#head.change(this.#audio.heard, { repeats: loop });
  }

  get region(): string | null {
    return this.#head.stateAt(this.#audio.heard).section.name;
  }

  /** At once, or at the end of what plays now. */
  goTo(region: string | RegionSpan, { loop = this.loop, leaveAt }: LeaveOptions = {}): void {
    const { place, section } = this.#head.stateAt(this.#audio.heard);
    const leave = leaveAt === undefined ? place : Math.min(leaveAt(place), section.to);
    this.#head.goTo(this.#audio.heard + leave - place, this.#find(region), loop);
  }

  steps(after: number, until: number): readonly Step[] {
    return this.#head.steps(after, until);
  }

  placeAt(at: number): number {
    return this.#head.at(at);
  }

  whenAt(place: number): number | null {
    return this.#head.whenAt(place, this.#audio.time);
  }

  fadeTo(volume: number): void {
    this.volume = volume;
  }

  stop(): void {
    this.playing = false;
  }
}

const silent = () => ({ volume: 1, pan: 0, muted: false, maxVoices: 16, fadeTo: () => {}, meter: () => [0, 0] as const, setEffects: () => {} });

/** Writes down what it is told, in words. */
export class FakeAudio implements AudioSystem {
  readonly log: string[] = [];
  readonly playing: readonly Voice[] = [];
  readonly unlocked = true;
  listener: SoundPlace | null = null;
  ear = { x: NaN, y: NaN };
  readonly voices: FakeVoice[] = [];
  readonly songs: FakeTracks[] = [];
  /** The clips of the project, for tests that name regions. */
  clips: MixerDef['clips'] = {};
  /** What the next frame hears of regions with events. */
  passing: RegionPassed[] = [];
  readonly latency = 1;
  readonly sampleRate = 48_000;
  readonly bufferBytes = 0;
  readonly sounding = [];
  offset = 0;
  /** The moment that is heard now, on the clock of the sound. */
  heard = 0;
  /** `performance.now()` of the last frame. */
  frame = NaN;
  readonly #buses = new Map<string, Bus>();

  readonly master = new MixerMaster({ ...silent(), ceiling: -1, reduction: () => 0 });

  bus(name: string): Bus {
    let bus = this.#buses.get(name);
    if (bus === undefined) {
      bus = new MixerBus(name, silent());
      this.#buses.set(name, bus);
    }
    return bus;
  }

  levels(): readonly [number, number] {
    return [0, 0];
  }

  play(clip: string, options: PlayOptions = {}): Voice {
    this.log.push(`play ${clip}`);
    const voice: FakeVoice = {
      ...{ clip, options },
      bus: this.bus(options.bus ?? 'SFX'),
      ...{ playing: true, paused: false, time: 0, duration: 1 },
      region: typeof options.region === 'string' ? options.region : null,
      goTo: () => {},
      ...{ volume: options.volume ?? 1, pitch: options.pitch ?? 1, pan: 0 },
      finished: Promise.resolve(),
      fadeTo: () => {},
      stop: () => {
        voice.playing = false;
      },
    };
    this.voices.push(voice);
    return voice;
  }

  get time(): number {
    return this.heard + 1;
  }

  /** The computer's clock is 10 s ahead of the sound that is heard. */
  heardAt(ms: number): number {
    return ms / 1000 - 10 - this.offset;
  }

  beginFrame(ms: number): void {
    this.frame = ms;
  }

  passed(): readonly RegionPassed[] {
    return this.passing.splice(0);
  }

  playSynced(tracks: readonly (string | SyncedTrackDef)[], options: SyncedOptions = {}): SyncedTracks {
    const song = new FakeTracks(
      this,
      tracks.map((each) => {
        const { clip, name = clip, volume = 1, pan = 0, muted = false, bus = 'Music' } = typeof each === 'string' ? { clip: each } : each;
        return { clip, name, volume, pan, muted, bus: this.bus(bus), fadeTo: () => {} };
      }),
      options,
    );
    this.songs.push(song);
    return song;
  }

  async load(path: string): Promise<void> {
    this.log.push(`load ${path}`);
  }

  pauseAll(bus = 'all'): void {
    this.log.push(`pause ${bus}`);
  }

  resumeAll(bus = 'all'): void {
    this.log.push(`resume ${bus}`);
  }

  playOneShot(clip: string): void {
    this.play(clip);
  }

  playMusic(clip: string | null): Voice | null {
    return clip === null ? null : this.play(clip);
  }

  onUnlock(listener: () => void): () => void {
    listener();
    return () => {};
  }

  stopAll(): void {
    this.log.push('stop');
  }

  update({ x, y }: { readonly x: number; readonly y: number }): void {
    this.ear = { x, y };
  }

  pause(): void {
    this.log.push('pause');
  }

  resume(): void {
    this.log.push('resume');
  }

  destroy(): void {
    this.log.push('destroy');
  }
}

export interface TestGame {
  readonly game: Game;
  readonly renderer: FakeRenderer;
  readonly world: FakeWorld<Node2D>;
  readonly worlds: FakeWorld<Node2D>[];
  readonly clock: FakeClock;
  readonly window: FakeWindow;
  readonly canvas: FakeCanvas;
  readonly errors: Error[];
  /** The addresses of all requests. */
  readonly requests: string[];
}

export interface TestSetup {
  project?: Partial<ProjectFile>;
  nodes?: readonly NodeDef[];
  /** Script classes, or whole modules, by path. */
  scripts?: Record<string, unknown>;
  /** Sizes of images by path. */
  images?: Record<string, readonly [number, number]>;
  options?: Partial<GameOptions>;
  platform?: Partial<Platform>;
  files?: Record<string, string>;
  running?: boolean;
  /** How large the canvas is on the page when the game starts. Default 1280 x 720. */
  box?: { width: number; height: number };
}

export function sceneFile(nodes: readonly NodeDef[]): SceneFile {
  return { format: 1, name: 'Test scene', nodes };
}

export function projectFile(changes: Partial<ProjectFile> = {}): ProjectFile {
  return { format: 1, name: 'Test', startScene: 'scenes/test.scene', ...changes };
}

/** What `launchGame` made and used, also when it failed. */
export function createPlatform(setup: TestSetup) {
  const clock = new FakeClock();
  const window = new FakeWindow();
  const requests: string[] = [];
  const renderers: FakeRenderer[] = [];
  const worlds: FakeWorld<Node2D>[] = [];
  const files: Record<string, string> = {
    'scenes/test.scene': JSON.stringify(sceneFile(setup.nodes ?? [])),
    ...setup.files,
  };
  const platform: Platform = {
    connectScreen: connectBrowser(window),
    clock,
    pageUrl: 'http://game.test/play/index.html',
    fetch: async (url) => {
      requests.push(url);
      const path = decodeURIComponent(url.replace('http://game.test/play/', ''));
      const image = setup.images?.[path];
      if (image !== undefined) return new Response(JSON.stringify(image));
      const text = files[path];
      return text === undefined ? new Response('', { status: 404 }) : new Response(text);
    },
    decodeImage: async (blob) => {
      const [width, height] = JSON.parse(await blob.text()) as [number, number];
      return { width, height, data: new Uint8Array(0) };
    },
    createRenderer: async (canvas, preference) => {
      const renderer = new FakeRenderer(canvas, preference);
      renderers.push(renderer);
      return renderer;
    },
    loadFont: async (family) => ({ family, remove: () => {} }),
    createCanvas: () => new FakeTextCanvas(),
    openSaves: () => new MemorySaves(),
    settings: new MemorySettings(),
    createPhysicsWorld: async (options: PhysicsWorldOptions) => {
      const world = new FakeWorld<Node2D>(options);
      worlds.push(world);
      return world;
    },
    createAudio: async () => new FakeAudio(),
    ...setup.platform,
  };
  return { clock, window, requests, renderers, worlds, platform };
}

/** Starts a game with stand-ins for the browser. It is paused, so that tests make its frames. */
export async function startTestGame(setup: TestSetup = {}): Promise<TestGame> {
  const { clock, window, requests, renderers, worlds, platform } = createPlatform(setup);
  const canvas = new FakeCanvas();
  if (setup.box !== undefined) canvas.css = setup.box;
  const errors: Error[] = [];
  const game = await launchGame(
    {
      canvas: canvas as unknown as HTMLCanvasElement,
      project: projectFile(setup.project),
      loadScript: async (path) => {
        const script = setup.scripts?.[path];
        if (script === undefined) throw new Error('No such module');
        return typeof script === 'function' ? { default: script } : script;
      },
      onError: (error) => errors.push(error),
      ...setup.options,
    },
    platform,
  );
  if (!setup.running) game.pause();
  const [renderer] = renderers;
  const [world] = worlds;
  // A test can also use the real physics, and then there is no fake world.
  const isReal = setup.platform?.createPhysicsWorld !== undefined;
  if (renderer === undefined || (world === undefined && !isReal)) throw new Error('The game made no parts');
  return { game, renderer, world: world!, worlds, clock, window, canvas, errors, requests };
}
