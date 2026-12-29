import type { Vec2 } from '../math.ts';
import type { Affine } from './affine.ts';
import type { Eye } from './draw-list.ts';
import { number, object, oneOf, optional, pair, type Place } from './files/check.ts';
import type { NodeState } from './node-state.ts';
import type { NodeContext, PartHooks } from './parts.ts';

export interface ParallaxDef {
  /** 1 moves with the world, 0 stays with the camera. 0.5 looks far away. Default [0.5, 0.5]. */
  readonly factor?: readonly [x: number, y: number];
  /** Repeats the picture without end. Default `none`. */
  readonly repeat?: 'none' | 'x' | 'y' | 'both';
  /** Moves on its own, in m/s, such as clouds. Default [0, 0]. */
  readonly drift?: readonly [x: number, y: number];
}

export const checkParallax = object<ParallaxDef>({
  factor: optional(pair(number)),
  repeat: optional(oneOf('none', 'x', 'y', 'both')),
  drift: optional(pair(number)),
});

/** More copies than this are a mistake, such as a picture of one pixel. */
const MAX_COPIES = 200;

/** Moves a node and those below it against the camera, to look farther away or nearer. */
export class Parallax implements PartHooks {
  readonly factor: Vec2 = { x: 0.5, y: 0.5 };
  repeat: 'none' | 'x' | 'y' | 'both' = 'none';
  readonly drift: Vec2 = { x: 0, y: 0 };
  #driftedX = 0;
  #driftedY = 0;

  tick(dt: number): void {
    this.#driftedX += this.drift.x * dt;
    this.#driftedY += this.drift.y * dt;
  }

  /** Changes `at`, where the node is drawn, and calls `draw` for each copy that can be seen. */
  place(eye: Eye, at: Affine, state: NodeState, draw: () => void): void {
    const { factor, repeat } = this;
    const x = at.tx + eye.x * (1 - factor.x) + this.#driftedX;
    const y = at.ty + eye.y * (1 - factor.y) + this.#driftedY;
    const picture = repeat === 'none' ? null : (state.sprite?.bounds ?? state.tilemap?.bounds ?? null);
    const width = picture === null ? 0 : picture.width * Math.hypot(at.a, at.b);
    const height = picture === null ? 0 : picture.height * Math.hypot(at.c, at.d);
    // The view is turned with the camera, so this covers it in every direction.
    const reach = Math.hypot(eye.width, eye.height) / 2;
    const columns = copies(x, eye.x, reach, repeat === 'x' || repeat === 'both' ? width : 0);
    const rows = copies(y, eye.y, reach, repeat === 'y' || repeat === 'both' ? height : 0);
    for (const row of rows) {
      for (const column of columns) {
        at.tx = column;
        at.ty = row;
        draw();
      }
    }
  }
}

/** Where to draw along one axis: once, or at every `size` meters inside of `reach`. */
function copies(at: number, eye: number, reach: number, size: number): readonly number[] {
  if (size <= 0) return [at];
  const first = Math.ceil((eye - reach - size - at) / size);
  const last = Math.floor((eye + reach + size - at) / size);
  const count = Math.min(last - first + 1, MAX_COPIES);
  return Array.from({ length: Math.max(count, 0) }, (_, index) => at + (first + index) * size);
}

export function makeParallax(def: ParallaxDef, _owner: NodeState, _at: Place, _context: NodeContext): Parallax {
  const parallax = new Parallax();
  if (def.factor) [parallax.factor.x, parallax.factor.y] = def.factor;
  if (def.drift) [parallax.drift.x, parallax.drift.y] = def.drift;
  parallax.repeat = def.repeat ?? 'none';
  return parallax;
}
