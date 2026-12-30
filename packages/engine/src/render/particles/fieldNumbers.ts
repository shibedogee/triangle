import { colorAt } from '../../color.ts';
import { type Ramp, rampAt } from '../../math.ts';
import type { ParticlesDraw } from '../types.ts';
import type { Placement } from '../visibleItems.ts';
import { STOPS } from './module.ts';

/** Where the numbers of `Field` are. */
const TINT = 8;
const MOTION = 12;
const TIME = 16;
const LOOKS = 20;
const SIZES = LOOKS + 4 * STOPS;

/**
 * Writes `Field` of `module.ts`, apart from where it is. As a surface, a field only covers what is behind it. See
 * `lighting/module.ts`.
 */
export function writeField(data: Float32Array, { field, tint, alpha }: ParticlesDraw, asSurface: boolean): void {
  const { texture, acceleration, size, color, alpha: opacity } = field;
  const light = asSurface ? 0 : 1 / 255;
  data[TINT] = ((tint >> 16) & 0xff) * light;
  data[TINT + 1] = ((tint >> 8) & 0xff) * light;
  data[TINT + 2] = (tint & 0xff) * light;
  data[TINT + 3] = Math.min(alpha, 1);
  const longer = 2 * Math.max(texture.width, texture.height);
  data.set([acceleration.x, acceleration.y, texture.width / longer, texture.height / longer], MOTION);
  data.set([field.time, stopsOf(size), stopsOf(color), stopsOf(opacity)], TIME);
  for (let stop = 0; stop < data[TIME + 1]!; stop++) data[SIZES + stop] = rampAt(size, partOf(stop, size));
  for (let stop = 0; stop < data[TIME + 2]!; stop++) {
    const rgb = colorAt(color, partOf(stop, color));
    data[LOOKS + 4 * stop] = (rgb >> 16) & 0xff;
    data[LOOKS + 4 * stop + 1] = (rgb >> 8) & 0xff;
    data[LOOKS + 4 * stop + 2] = rgb & 0xff;
  }
  for (let stop = 0; stop < data[TIME + 3]!; stop++) data[LOOKS + 4 * stop + 3] = rampAt(opacity, partOf(stop, opacity));
}

/** Writes the rest of `Field`: from meters to -1 to 1, and how far apart the lines are that particles are drawn on. */
export function writeFieldPlace(data: Float32Array, { a, b, c, d, tx, ty }: Placement, grid: number): void {
  data.set([a, c, tx, grid, b, d, ty, 0]);
}

type Stops = number | readonly number[];

const stopsOf = (ramp: Stops): number => (typeof ramp === 'number' ? 1 : Math.min(Math.max(ramp.length, 1), STOPS));

/** Where a stop is in the life, from 0 to 1. */
const partOf = (stop: number, ramp: Stops & Ramp): number => (stop === 0 ? 0 : stop / (stopsOf(ramp) - 1));
