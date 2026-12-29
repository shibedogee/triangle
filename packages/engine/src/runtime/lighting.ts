import { colorAt } from '../color.ts';
import { type Point, toVec2, type Vec2 } from '../math.ts';
import { signedArea } from '../outline.ts';
import type { LightDraw, LightItem, Texture } from '../render/types.ts';
import type { Affine } from './affine.ts';
import { buildDaylight } from './daylight.ts';
import type { DrawList, Eye } from './draw-list.ts';
import { arrayOf, boolean, type Check, color, notNegative, number, object, oneOf, optional, pair, parseColor, type Place, positive } from './files/check.ts';
import type { NodeState } from './node-state.ts';
import type { NodeContext } from './parts.ts';
import { castRays, fillBetween } from './light-rays.ts';
import { MeshBuilder, packColor } from './quads.ts';
import { api, current } from './running.ts';
import { shapesOf } from './solid-shapes.ts';

/** The light of one scene. */
export class LightingState {
  /** False draws everything at full brightness, as if there were no lights. */
  enabled = false;
  /** The color of the light that is everywhere. Black is a dark cave. */
  ambient = 0xffffff;
}

const lighting = (): LightingState => current('Lighting').scenes.main.lighting;

/** The light of the running scene. */
export const Lighting = api({
  get enabled(): boolean {
    return lighting().enabled;
  },
  set enabled(enabled: boolean) {
    lighting().enabled = enabled;
  },
  get ambient(): number {
    return lighting().ambient;
  },
  set ambient(ambient: number) {
    lighting().ambient = ambient;
  },
});

export type LightKind = 'point' | 'cone' | 'directional';

export interface LightDef {
  /**
   * `point` shines all around, `cone` to the right side of the node. `directional` is like the sun:
   * it shines on everything, wherever the node is, and goes to its right side. Default `point`.
   */
  readonly kind?: LightKind;
  /** `#RRGGBB`. Default white. */
  readonly color?: string;
  /** Default 1. */
  readonly intensity?: number;
  /** How far it reaches, in meters. Directional light has no end. Default 5. */
  readonly radius?: number;
  /** The width of a cone in radians. Default 0.8. */
  readonly angle?: number;
  /** Whether occluders cast shadows in it. Default false. */
  readonly shadows?: boolean;
  /**
   * Meters in front of the picture. It matters for sprites with a normal map. For directional light,
   * how many meters it comes nearer with each meter that it goes sideways. Default 1.
   */
  readonly height?: number;
}

export const checkLight = object<LightDef>({
  kind: optional(oneOf('point', 'cone', 'directional')),
  color: optional(color),
  intensity: optional(notNegative),
  radius: optional(positive),
  angle: optional(positive),
  shadows: optional(boolean),
  height: optional(notNegative),
});

/** A piece of an outline in the world, which stops light. */
export interface Edge {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  /**
   * From which side it stops light. An outline goes clockwise on screen. `inside` lets light into
   * the outline, so that the thing itself is lit, and stops it where it would leave again.
   */
  readonly from: 'inside' | 'outside' | 'both';
  /** How many meters the light goes on behind it. Less than 0 if it ends before. */
  readonly depth: number;
}

/** What one node puts in the way of light. */
export interface Shade {
  readonly owner: NodeState;
  readonly edges: readonly Edge[];
}

/** Rays of a light without anything in its way. More make the edge of its reach rounder. */
const RAYS = 24;
/** The rays reach a little too far, so that the circle fits into the shape that they make. */
const REACH = 1 / Math.cos(Math.PI / RAYS);
/** The part of a cone's width in which it fades at each side. */
const SOFT_EDGE = 0.15;
/** A brighter light than this looks no different. */
const MAX_INTENSITY = 8;
/** Divides the circle around a light, so that a ray only looks at the edges in its direction. */
const SECTORS = 64;
const TURN = 2 * Math.PI;
/**
 * In pixels of an image at its usual size. An outline runs beside the pixels of the picture rather than along
 * them, and a lamp in it would light up single pixels of what is behind the picture all around its edge.
 */
const OVERLAP = 1.5;

/**
 * Lights up the world around the node, or all of it if the light is directional. It only shows where
 * `Lighting.ambient` is dark.
 */
export class Light {
  kind: LightKind = 'point';
  color = 0xffffff;
  /** 0 is off, 1 is normal. */
  intensity = 1;
  /** How far it reaches, in meters. Directional light has no end. */
  radius = 5;
  /** The width of a cone in radians. */
  angle = 0.8;
  /** Whether occluders cast shadows in it. */
  shadows = false;
  /**
   * Meters in front of the picture. It matters for sprites with a normal map: the lower the light,
   * the more every bump shows. For directional light, how many meters it comes nearer with each
   * meter that it goes sideways: 0 comes from the side, 1 at an angle of 45 degrees, and a large
   * number from the front.
   */
  height = 1;
  readonly #mesh = new MeshBuilder(false, true);
  #key = '';
  /** Of directional light, for each camera, since it is only built where a camera looks. */
  readonly #daylight = new WeakMap<DrawList, MeshBuilder>();

  /** Whether the circle has light, without shadows. */
  reaches(at: Readonly<Affine>, x: number, y: number, radius: number): boolean {
    return this.kind === 'directional' || Math.hypot(at.tx - x, at.ty - y) < this.radius + radius;
  }

  /** Adds the light to a list, for a place in the world where it is. */
  shine(items: LightItem[], at: Readonly<Affine>, glow: Texture, edges: readonly Edge[], list: DrawList): void {
    const strength = Math.min(this.intensity, MAX_INTENSITY);
    if (!(strength > 0)) return;
    // Lights keep their size when the node is scaled, but turn with it.
    const facing = Math.atan2(at.b, at.a);
    if (this.kind === 'directional') {
      const { eye } = list;
      let mesh = this.#daylight.get(list);
      if (mesh === undefined) this.#daylight.set(list, (mesh = new MeshBuilder(false, true)));
      buildDaylight(mesh, facing, eye, reachOf(eye), edges);
      this.#add(items, mesh, eye.x, eye.y, strength, this.height);
    } else if (this.radius > 0) {
      this.#build(at.tx, at.ty, facing, glow, edges);
      this.#add(items, this.#mesh, at.tx, at.ty, strength, this.height / this.radius);
    }
  }

  #add(items: LightItem[], mesh: MeshBuilder, tx: number, ty: number, strength: number, distance: number): void {
    // More than full brightness is the same light several times.
    for (let left = strength; left > 0; left -= 1) {
      items.push({
        mesh,
        ...{ a: 1, b: 0, c: 0, d: 1, tx, ty },
        tint: colorAt([0x000000, this.color], Math.min(left, 1)),
        alpha: 1,
        blend: 'add',
        z: 0,
        distance: Math.max(distance, 0),
      } satisfies LightItem);
    }
  }

  /** Triangles around the light, which end where the light does. */
  #build(x: number, y: number, facing: number, glow: Texture, edges: readonly Edge[]): void {
    const { kind, radius } = this;
    const near = edges.length === 0 ? [] : nearEdges(edges, x, y, radius * REACH);
    const isCone = kind === 'cone' && this.angle < TURN;
    const half = Math.min(this.angle, TURN) / 2;
    // Without shadows it looks the same as in the last picture most of the time.
    const key = near.length > 0 ? '' : isCone ? `${radius} ${half} ${facing}` : `${radius}`;
    if (key !== '' && key === this.#key) return;
    this.#key = key;

    const from = isCone ? facing - half : 0;
    const span = isCone ? 2 * half : TURN;
    const farthest = radius * REACH;
    const steps = Math.max(Math.ceil((span / TURN) * RAYS), 2);
    const angles = Array.from({ length: steps - 1 }, (_, step) => (span * (step + 1)) / steps);
    if (isCone) angles.push(span * SOFT_EDGE, span * (1 - SOFT_EDGE));
    const corners = near.flatMap(({ start, end }) => [turnOf(start - from), turnOf(end - from)]);
    const sectors = sortIntoSectors(near);
    const rays = castRays([0, span], angles, corners, (at, beside) => reach(near, sectors, from + at, from + beside, farthest));

    const mesh = this.#mesh.begin(glow);
    mesh.reserve(2 * rays.length + 1, 9 * rays.length);
    const bright = packColor(0xffffff, 1);
    // The glow is a circle that fills its texture.
    const add = (px: number, py: number, shade: number): number =>
      mesh.vertex(px, py, 0.5 + px / (2 * radius), 0.5 + py / (2 * radius), shade);
    const middle = add(0, 0, bright);
    fillBetween(mesh, rays, () => middle, ({ at }, distance) => {
      const side = isCone ? Math.min(Math.min(at, span - at) / (span * SOFT_EDGE), 1) : 1;
      // It fades along the ray, and gets no darker where something stops it early.
      const shade = side >= 1 ? bright : packColor(0xffffff, 1 + ((side - 1) * distance) / farthest);
      return add(Math.cos(from + at) * distance, Math.sin(from + at) * distance, shade);
    });
    mesh.end();
  }
}

/** An edge as seen from a light. */
interface SeenEdge extends Edge {
  /** The angles between which it is, clockwise. `end` can be more than a full turn. */
  readonly start: number;
  readonly end: number;
}

const turnOf = (angle: number): number => ((angle % TURN) + TURN) % TURN;

/** The edges that a light can reach, relative to it. */
function nearEdges(edges: readonly Edge[], x: number, y: number, radius: number): SeenEdge[] {
  const near: SeenEdge[] = [];
  for (const edge of edges) {
    const x1 = edge.x1 - x;
    const y1 = edge.y1 - y;
    const dx = edge.x2 - edge.x1;
    const dy = edge.y2 - edge.y1;
    const length = dx * dx + dy * dy;
    if (length === 0) continue;
    const part = Math.min(Math.max(-(x1 * dx + y1 * dy) / length, 0), 1);
    if (Math.hypot(x1 + dx * part, y1 + dy * part) >= radius) continue;
    const x2 = x1 + dx;
    const y2 = y1 + dy;
    // Whether it goes clockwise around the light, as angles do on screen. Then this is its inside.
    const isInside = x1 * y2 - y1 * x2 >= 0;
    if (edge.from !== 'both' && (edge.from === 'inside') !== isInside) continue;
    const start = turnOf(isInside ? Math.atan2(y1, x1) : Math.atan2(y2, x2));
    const end = turnOf(isInside ? Math.atan2(y2, x2) : Math.atan2(y1, x1));
    near.push({ ...edge, x1, y1, x2, y2, start, end: end < start ? end + TURN : end });
  }
  return near;
}

/** For each part of the circle, the numbers of the edges that are in it. */
function sortIntoSectors(edges: readonly SeenEdge[]): readonly number[][] {
  if (edges.length === 0) return [];
  const sectors = Array.from({ length: SECTORS }, (): number[] => []);
  edges.forEach(({ start, end }, index) => {
    const first = Math.floor((start / TURN) * SECTORS - 0.01);
    const last = Math.floor((end / TURN) * SECTORS + 0.01);
    for (let sector = first; sector <= Math.min(last, first + SECTORS - 1); sector++) {
      sectors[(sector + SECTORS) % SECTORS]!.push(index);
    }
  });
  return sectors;
}

/**
 * How far a ray from the light gets. What it meets is looked for in the direction `beside`, which is next to it
 * if a corner is on the ray itself.
 */
function reach(edges: readonly SeenEdge[], sectors: readonly number[][], angle: number, beside: number, farthest: number): number {
  if (edges.length === 0) return farthest;
  let nearest = farthest;
  let found: SeenEdge | null = null;
  const [bx, by] = [Math.cos(beside), Math.sin(beside)];
  for (const index of sectors[Math.floor((turnOf(beside) / TURN) * SECTORS) % SECTORS]!) {
    const edge = edges[index]!;
    const { x1, y1, x2, y2, depth } = edge;
    const ex = x2 - x1;
    const ey = y2 - y1;
    const slope = bx * ey - by * ex;
    if (Math.abs(slope) < 1e-12) continue;
    const distance = (x1 * ey - y1 * ex) / slope;
    const along = (x1 * by - y1 * bx) / slope;
    if (distance >= 0 && along >= -1e-9 && along <= 1 + 1e-9 && distance + depth < nearest) {
      nearest = Math.max(distance + depth, 0);
      found = edge;
    }
  }
  if (found === null || angle === beside) return nearest;
  const { x1, y1, x2, y2, depth } = found;
  const [ex, ey] = [x2 - x1, y2 - y1];
  const distance = (x1 * ey - y1 * ex) / (Math.cos(angle) * ey - Math.sin(angle) * ex);
  // An edge that points at the light is nearly parallel to the ray, which can miss it.
  const isOnEdge = distance >= 0 && distance <= Math.max(Math.hypot(x1, y1), Math.hypot(x2, y2)) + 1e-3;
  return isOnEdge ? Math.min(Math.max(distance + depth, 0), farthest) : nearest;
}

export interface OccluderDef {
  /**
   * The outline in meters around the node. By default the shapes of its body and its solid tiles. A node
   * with neither has the outline of its sprite.
   */
  readonly points?: readonly Point[];
}

const checkPoint: Check = (value, at) => {
  if (Array.isArray(value)) pair(number)(value, at);
  else object<Vec2>({ x: number, y: number })(value, at);
};

export const checkOccluder = object<OccluderDef>({ points: optional(arrayOf(checkPoint, 2)) });

/**
 * Casts a shadow in lights that have shadows turned on, in the shape of the node's body or solid tiles. A
 * node with neither casts that of its sprite, as far as its image can be seen.
 */
export class Occluder {
  /** False casts none. */
  enabled = true;
  readonly #points: readonly Vec2[] | null;
  readonly #inset: number;

  /** Light ends `inset` meters before the far side of an outline. */
  constructor(points: readonly Vec2[] | null, inset: number) {
    this.#points = points;
    this.#inset = inset;
  }

  /** Adds its edges in the world. `at` is where the node is drawn. */
  collect(edges: Edge[], at: Readonly<Affine>, state: NodeState): void {
    if (!this.enabled) return;
    if (this.#points !== null) {
      addOutline(edges, [...this.#points, this.#points[0]!], at, this.#inset);
      return;
    }
    const { body, sprite, tilemap } = state;
    const before = edges.length;
    tilemap?.collectEdges(edges, at);
    if (body === null || body.alive) {
      // Shapes keep their size when the node is scaled.
      const scale = Math.hypot(at.a, at.b) || 1;
      const turned = { a: at.a / scale, b: at.b / scale, c: -at.b / scale, d: at.a / scale, tx: at.tx, ty: at.ty };
      for (const { trigger, outline } of shapesOf(state)) if (!trigger) addOutline(edges, outline, turned, this.#inset);
    }
    if (edges.length > before || sprite === null) return;
    for (const outline of sprite.outlines) {
      const points = outline.map(([x, y]) => ({ x, y }));
      addOutline(edges, [...points, points[0]!], at, this.#inset, signedArea(outline) < 0);
    }
  }
}

/** Closed outlines let light in and stop it at their far side, or where a hole in them begins. */
function addOutline(edges: Edge[], points: readonly Vec2[], at: Readonly<Affine>, inset: number, isHole = false): void {
  const placed = points.map(({ x, y }) => ({ x: at.a * x + at.c * y + at.tx, y: at.b * x + at.d * y + at.ty }));
  const first = placed[0]!;
  const last = placed.at(-1)!;
  const isClosed = placed.length > 3 && first.x === last.x && first.y === last.y;
  let area = 0;
  for (let i = 1; i < placed.length; i++) {
    area += placed[i - 1]!.x * placed[i]!.y - placed[i]!.x * placed[i - 1]!.y;
  }
  if (area < 0 !== isHole) placed.reverse();
  for (let i = 1; i < placed.length; i++) {
    const { x: x1, y: y1 } = placed[i - 1]!;
    const { x: x2, y: y2 } = placed[i]!;
    edges.push({ x1, y1, x2, y2, from: isClosed ? 'inside' : 'both', depth: isClosed ? -inset : 0 });
  }
}

/** Whether a node is the other one or above it. */
function holds(state: NodeState, other: NodeState): boolean {
  for (let above: NodeState | null = other; above !== null; above = above.parent) if (above === state) return true;
  return false;
}

/** Everything that is in the way of light. */
export function collectShades(states: readonly NodeState[]): readonly Shade[] {
  const shades: Shade[] = [];
  for (const state of states) {
    const edges: Edge[] = [];
    state.occluder?.collect(edges, state.drawn, state);
    if (edges.length > 0) shades.push({ owner: state, edges });
  }
  return shades;
}

/** What is in the way of the light of one node. A lamp isn't in the shadow of whoever carries it. */
export const shadesFor = (light: NodeState, shades: readonly Shade[]): readonly Shade[] => shades.filter(({ owner }) => !holds(owner, light));

/** From the middle of a view to its corners, however it is turned. */
const reachOf = ({ width, height }: Eye): number => Math.hypot(width, height) / 2;

/** The light in what a list shows, or null if the scene has none. */
export function collectLight(
  { enabled, ambient }: LightingState,
  states: readonly NodeState[],
  list: DrawList,
  glow: () => Texture,
): LightDraw | null {
  if (!enabled) return null;
  const items: LightItem[] = [];
  const { x, y } = list.eye;
  const lights = states.filter(({ light, drawn }) => light?.reaches(drawn, x, y, reachOf(list.eye)));
  const shades = lights.some(({ light }) => light!.shadows) ? collectShades(states) : [];
  for (const state of lights) {
    const edges = state.light!.shadows ? shadesFor(state, shades).flatMap(({ edges }) => edges) : [];
    state.light!.shine(items, state.drawn, glow(), edges, list);
  }
  return { ambient, lights: items };
}

export function makeLight(def: LightDef, _owner: NodeState, _at: Place, _context: NodeContext): Light {
  const light = new Light();
  light.kind = def.kind ?? 'point';
  light.color = parseColor(def.color ?? '#ffffff');
  light.intensity = def.intensity ?? 1;
  light.radius = def.radius ?? 5;
  light.angle = def.angle ?? 0.8;
  light.shadows = def.shadows ?? false;
  light.height = def.height ?? 1;
  return light;
}

export function makeOccluder(def: OccluderDef, _owner: NodeState, _at: Place, { project }: NodeContext): Occluder {
  return new Occluder(def.points?.map(toVec2) ?? null, OVERLAP / project.world.pixelsPerMeter);
}
