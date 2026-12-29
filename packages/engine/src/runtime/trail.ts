import { colorAt } from '../color.ts';
import { type Ramp, rampAt } from '../math.ts';
import type { BlendMode, Texture } from '../render/types.ts';
import { type Affine, IDENTITY } from './affine.ts';
import type { DrawList } from './draw-list.ts';
import { arrayOf, type Check, color, fraction, notNegative, object, optional, parseColor, type Place, positive, text } from './files/check.ts';
import type { NodeState } from './node-state.ts';
import type { NodeContext, PartHooks, Visual } from './parts.ts';
import { MeshBuilder, packColor } from './quads.ts';
import { checkBlend } from './sprite.ts';

export interface TrailDef {
  /** How many seconds a point of the trail lasts. Default 0.5. */
  readonly lifetime?: number;
  /** Meters, from the newest to the oldest point. Default [0.2, 0]. */
  readonly width?: Ramp;
  /** Colors from the newest to the oldest point. Default white. */
  readonly color?: string | readonly string[];
  /** From the newest to the oldest point, 0 to 1. Default [1, 0]. */
  readonly alpha?: Ramp;
  /** An image that is stretched along the trail, with its left side at the node. */
  readonly texture?: string;
  /** Default `normal`. */
  readonly blend?: BlendMode;
}

/** One value, or several that are spread over a span. */
export function rampOf(check: Check): Check {
  const several = arrayOf(check, 1);
  return (value, at) => (Array.isArray(value) ? several : check)(value, at);
}

export function parseColors(value: string | readonly string[]): number | readonly number[] {
  return typeof value === 'string' ? parseColor(value) : value.map(parseColor);
}

export const checkTrail = object<TrailDef>({
  lifetime: optional(positive),
  width: optional(rampOf(notNegative)),
  color: optional(rampOf(color)),
  alpha: optional(rampOf(fraction)),
  texture: optional(text),
  blend: optional(checkBlend),
});

interface TrailPoint {
  readonly x: number;
  readonly y: number;
  /** When it was made, on the clock of the trail. */
  readonly time: number;
}

/** Points that are nearer than this add nothing to the picture. In meters. */
const MIN_STEP = 0.01;

/** A ribbon that follows the node, such as the swing of a sword or smoke. */
export class Trail implements Visual, PartHooks {
  /** False stops adding to it. What is there fades out. */
  active = true;
  lifetime = 0.5;
  width: Ramp = [0.2, 0];
  color: number | readonly number[] = 0xffffff;
  alpha: Ramp = [1, 0];
  blend: BlendMode = 'normal';
  /** It is in the world and not at the node. */
  readonly bounds = null;
  readonly #texture: Texture | null;
  readonly #mesh = new MeshBuilder(false, true);
  /** The oldest first. */
  #points: TrailPoint[] = [];
  #time = 0;

  constructor(texture: Texture | null) {
    this.#texture = texture;
  }

  /** Takes the whole trail away, for example before a teleport. */
  clear(): void {
    this.#points = [];
  }

  tick(dt: number): void {
    this.#time += dt;
    const oldest = this.#time - this.lifetime;
    let gone = 0;
    // The last one that is too old is still the end of a piece that can be seen.
    while (gone + 1 < this.#points.length && this.#points[gone + 1]!.time < oldest) gone += 1;
    if (this.#points.length === 1 && this.#points[0]!.time < oldest) gone = 1;
    if (gone > 0) this.#points.splice(0, gone);
  }

  /** The points come from where the node is drawn, so that the trail begins exactly there. */
  draw(list: DrawList, at: Readonly<Affine>, z: number): void {
    const last = this.#points.at(-1);
    const head: TrailPoint = { x: at.tx, y: at.ty, time: this.#time };
    if (this.active && (last === undefined || Math.hypot(head.x - last.x, head.y - last.y) >= MIN_STEP)) {
      this.#points.push(head);
    }
    this.#build(this.active ? head : null);
    list.mesh(this.#mesh, IDENTITY, z, 0xffffff, 1, this.blend);
  }

  #build(head: TrailPoint | null): void {
    const mesh = this.#mesh.begin(this.#texture);
    const points = [...this.#points];
    const newest = points.at(-1);
    if (head !== null && newest !== undefined && (newest.x !== head.x || newest.y !== head.y)) points.push(head);
    points.reverse();
    const last = points.length - 1;
    if (last > 0) {
      const first = mesh.reserve(points.length * 2, last * 6);
      for (let index = 0; index <= last; index++) {
        const { x, y, time } = points[index]!;
        const before = points[Math.max(index - 1, 0)]!;
        const after = points[Math.min(index + 1, last)]!;
        const length = Math.hypot(after.x - before.x, after.y - before.y) || 1;
        const age = Math.min((this.#time - time) / this.lifetime, 1);
        const half = rampAt(this.width, age) / 2;
        const sideX = (-(after.y - before.y) / length) * half;
        const sideY = ((after.x - before.x) / length) * half;
        const shade = packColor(colorAt(this.color, age), rampAt(this.alpha, age));
        mesh.vertex(x + sideX, y + sideY, age, 0, shade);
        mesh.vertex(x - sideX, y - sideY, age, 1, shade);
        if (index === last) continue;
        const corner = first + index * 2;
        mesh.triangle(corner, corner + 1, corner + 2);
        mesh.triangle(corner + 1, corner + 3, corner + 2);
      }
    }
    mesh.end();
  }
}

export function makeTrail(def: TrailDef, _owner: NodeState, _at: Place, { assets }: NodeContext): Trail {
  const trail = new Trail(def.texture === undefined ? null : assets.texture(def.texture));
  trail.lifetime = def.lifetime ?? 0.5;
  trail.width = def.width ?? [0.2, 0];
  trail.color = parseColors(def.color ?? '#ffffff');
  trail.alpha = def.alpha ?? [1, 0];
  trail.blend = def.blend ?? 'normal';
  return trail;
}
