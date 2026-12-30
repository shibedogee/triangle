import { type Point, toVec2, type Vec2 } from '../math.ts';
import type { MeshDraw, View } from '../render/types.ts';
import { apply } from './affine.ts';
import { Drawing } from './drawing.ts';
import { api, current } from './running.ts';
import type { Unsubscribe } from './signal.ts';
import type { Stage } from './stage.ts';
import { TextBlock } from './text-block.ts';
import { worldMatrix } from './transform.ts';

/** Of the last frame, except `fps`, which is an average. Times are in milliseconds. */
export interface GameStats {
  fps: number;
  /** All the work of the engine and the scripts, without what the browser and the GPU do. */
  frameMs: number;
  /** Hooks, contact listeners, and taking nodes to their bodies. */
  scriptsMs: number;
  physicsMs: number;
  renderMs: number;
  /** Telling the browser what to play, from where. It mixes the sound itself, beside the game. */
  audioMs: number;
  drawCalls: number;
  sprites: number;
  bodies: number;
  /** Pairs of shapes that touch each other. */
  contacts: number;
  /** Clips that play. */
  voices: number;
}

/** How to draw a help line. */
export interface DebugStyle {
  /** Default a bright green. */
  readonly color?: number;
  /** Seconds that it stays. Default 0: one frame. */
  readonly duration?: number;
}

export type LogLevel = 'log' | 'warn' | 'error';

/** Where `Debug` writes to. The editor puts its own console here. */
export type LogTarget = (level: LogLevel, values: readonly unknown[]) => void;

interface Mark {
  readonly draw: (drawing: Drawing, lineWidth: number) => void;
  readonly until: number;
}

interface Label {
  readonly at: Vec2;
  readonly text: string;
  readonly color: number;
  readonly until: number;
}

const GREEN = 0x33ff66;
/** Pixels of the game's resolution. */
const LINE = 1.5;
const LETTERS = 14;

/** The colors of navigation meshes and of the ways over them. */
const MESH = 0x2dd4bf;
const WAY = 0xffb224;

function drawNavigation({ tree }: Stage, drawing: Drawing, lineWidth: number): void {
  for (const state of tree.meshes) {
    const at = worldMatrix(state);
    for (const polygon of state.navmesh!.polygons) {
      drawing.polygon(polygon.map(({ x, y }) => apply(at, x, y)), { fill: MESH, fillAlpha: 0.12, stroke: MESH, lineWidth });
    }
  }
  for (const { agent, node2D } of tree.agents) {
    if (!agent!.moving) continue;
    drawing.line([node2D.worldPosition, ...agent!.path], { stroke: WAY, lineWidth });
    const { x, y } = agent!.path.at(-1)!;
    drawing.circle(x, y, 3 * lineWidth, { fill: WAY });
  }
}

/** What `Debug` does for one game. */
export class DebugTools {
  readonly enabled: boolean;
  readonly stats: GameStats = {
    fps: 0,
    frameMs: 0,
    scriptsMs: 0,
    physicsMs: 0,
    renderMs: 0,
    audioMs: 0,
    drawCalls: 0,
    sprites: 0,
    bodies: 0,
    contacts: 0,
    voices: 0,
  };
  showColliders = false;
  showNavigation = false;
  /** What is shown in the Watch panel, by its label. */
  readonly watched = new Map<string, () => unknown>();
  /** Milliseconds of the last frame by the label given to `measure`. */
  readonly measured = new Map<string, number>();
  /** What was made for the first time in the last frame, which often takes longer than the next times. */
  readonly firsts: string[] = [];
  /** How many frames there were. */
  frames = 0;
  readonly #known = new Set<string>();
  readonly #log: LogTarget;
  #marks: Mark[] = [];
  readonly #drawing = new Drawing();
  #labels: Label[] = [];
  /** The texts of the last picture. Most of them are there in the next one too. */
  #blocks = new Map<string, TextBlock>();

  constructor(enabled: boolean, log: LogTarget) {
    this.enabled = enabled;
    this.#log = log;
  }

  beginFrame(): void {
    this.frames += 1;
    this.measured.clear();
    this.firsts.length = 0;
  }

  /** Call with the path of each prefab that a node is made from. */
  made(path: string): void {
    if (!this.enabled || this.#known.has(path)) return;
    this.#known.add(path);
    this.firsts.push(path);
  }

  write(level: LogLevel, values: readonly unknown[]): void {
    if (this.enabled || level === 'error') this.#log(level, values);
  }

  mark({ duration = 0 }: DebugStyle, draw: Mark['draw']): void {
    if (this.enabled) this.#marks.push({ draw, until: current('Debug').time.now + duration });
  }

  label({ duration = 0, color = GREEN }: DebugStyle, at: Vec2, text: string): void {
    if (this.enabled) this.#labels.push({ at, text, color, until: current('Debug').time.now + duration });
  }

  /** The help lines, as one more view over the world. Null if there are none. */
  view(stage: Stage, now: number, density: number): View | null {
    const texts = this.#write(stage, density);
    this.#labels = this.#labels.filter(({ until }) => until > now);
    if (this.#marks.length === 0 && texts.length === 0 && !this.showColliders && !this.showNavigation) return null;
    const { camera } = stage;
    const drawing = this.#drawing.clear();
    const lineWidth = LINE / camera.pixelsPerMeter;
    if (this.showNavigation) drawNavigation(stage, drawing, lineWidth);
    if (this.showColliders) stage.world.draw(drawing, lineWidth);
    for (const { draw } of this.#marks) draw(drawing, lineWidth);
    this.#marks = this.#marks.filter(({ until }) => until > now);
    const item: MeshDraw = {
      mesh: drawing.mesh,
      ...{ a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
      tint: 0xffffff,
      alpha: 1,
      z: 0,
    };
    return { camera: camera.lookAt, items: [item, ...texts], viewport: camera.viewport };
  }

  /** `density` is how many pixels of the canvas make one of the game. */
  #write({ camera }: Stage, density: number): MeshDraw[] {
    const before = this.#blocks;
    const blocks = new Map<string, TextBlock>();
    const items = this.#labels.map(({ at, text, color }): MeshDraw => {
      const { assets, project } = current('Debug');
      const block = blocks.get(text) ?? before.get(text) ?? new TextBlock(assets, project.text.font, 1);
      blocks.set(text, block);
      block.text = text;
      block.size = LETTERS;
      const scale = 1 / camera.pixelsPerMeter;
      const mesh = block.mesh(density);
      return { mesh, a: scale, b: 0, c: 0, d: scale, tx: at.x, ty: at.y, tint: color, alpha: 1, z: 1 };
    });
    for (const [text, block] of before) if (!blocks.has(text)) block.free();
    this.#blocks = blocks;
    return items;
  }
}

const debug = (): DebugTools => current('Debug').debug;

/** Helps to find out what a game does. In a release export these calls do nothing, except `error`. */
export const Debug = api({
  /** False in a release export. */
  get enabled(): boolean {
    return debug().enabled;
  },
  log: (...values: unknown[]): void => debug().write('log', values),
  warn: (...values: unknown[]): void => debug().write('warn', values),
  /** The game goes on. */
  error: (...values: unknown[]): void => debug().write('error', values),
  /** Throws an error with this message unless the condition is true. */
  assert(condition: unknown, message: string): asserts condition {
    if (debug().enabled && !condition) throw new Error(message);
  },
  /** Shows a value in the Watch panel while the game plays. */
  watch(label: string, read: () => unknown): Unsubscribe {
    const { watched } = debug();
    watched.set(label, read);
    return () => {
      if (watched.get(label) === read) watched.delete(label);
    };
  },
  /** Draws a line in the world. */
  line(from: Point, to: Point, style: DebugStyle = {}): void {
    const ends = [toVec2(from), toVec2(to)];
    const { color: stroke = GREEN } = style;
    debug().mark(style, (drawing, lineWidth) => drawing.line(ends, { stroke, lineWidth }));
  },
  circle(center: Point, radius: number, style: DebugStyle = {}): void {
    const { x, y } = toVec2(center);
    const { color: stroke = GREEN } = style;
    debug().mark(style, (drawing, lineWidth) => drawing.circle(x, y, radius, { stroke, lineWidth }));
  },
  /** `center` is the middle of the rectangle. */
  box(center: Point, width: number, height: number, style: DebugStyle = {}): void {
    const { x, y } = toVec2(center);
    const { color: stroke = GREEN } = style;
    debug().mark(style, (drawing, lineWidth) =>
      drawing.rect(x - width / 2, y - height / 2, width, height, { stroke, lineWidth }),
    );
  },
  /** Writes text in the world, around a point. */
  text(at: Point, text: string, style: DebugStyle = {}): void {
    debug().label(style, toVec2(at), String(text));
  },
  /** Shows the shapes of all bodies. */
  get showColliders(): boolean {
    return debug().showColliders;
  },
  set showColliders(show: boolean) {
    debug().showColliders = debug().enabled && show;
  },
  /** Shows navigation meshes, and the ways that characters with an `agent` are going. */
  get showNavigation(): boolean {
    return debug().showNavigation;
  },
  set showNavigation(show: boolean) {
    debug().showNavigation = debug().enabled && show;
  },
  /** What the last frame took. */
  get stats(): Readonly<GameStats> {
    return debug().stats;
  },
  /** Runs a function and shows its time in the Profiler under this name. */
  measure<T>(label: string, run: () => T): T {
    const { measured, enabled } = debug();
    if (!enabled) return run();
    const start = performance.now();
    try {
      return run();
    } finally {
      measured.set(label, (measured.get(label) ?? 0) + performance.now() - start);
    }
  },
});
