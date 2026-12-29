import type { Vec2 } from './math.ts';

/** A source of random numbers. The same seed always gives the same numbers. */
export interface RandomSource {
  /** Starts over with this seed. */
  seed: number;
  next(): number;
  range(min: number, max: number): number;
  int(min: number, max: number): number;
  chance(probability: number): boolean;
  pick<T>(items: readonly T[]): T;
  weighted<T>(items: readonly T[], weights: readonly number[]): T;
  shuffle<T>(items: readonly T[]): T[];
  direction(): Vec2;
  inCircle(radius: number): Vec2;
}

class Source implements RandomSource {
  #seed = 0;
  #state = 0;

  constructor(seed: number) {
    this.seed = seed;
  }

  get seed(): number {
    return this.#seed;
  }

  set seed(seed: number) {
    this.#seed = seed;
    // Both halves of the number count, so that 0.1 and 0.2 are different seeds.
    const bits = new Uint32Array(new Float64Array([seed]).buffer);
    this.#state = (bits[0]! ^ Math.imul(bits[1]!, 0x9e3779b1)) >>> 0;
  }

  /** Mulberry32: small, fast, and good enough for games. */
  next(): number {
    this.#state = (this.#state + 0x6d2b79f5) >>> 0;
    let bits = this.#state;
    bits = Math.imul(bits ^ (bits >>> 15), bits | 1);
    bits ^= bits + Math.imul(bits ^ (bits >>> 7), bits | 61);
    return ((bits ^ (bits >>> 14)) >>> 0) / 2 ** 32;
  }

  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }

  int(min: number, max: number): number {
    return Math.floor(this.range(Math.ceil(min), Math.floor(max) + 1));
  }

  chance(probability: number): boolean {
    return this.next() < probability;
  }

  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new Error("Can't pick from an empty list");
    return items[Math.floor(this.next() * items.length)]!;
  }

  weighted<T>(items: readonly T[], weights: readonly number[]): T {
    const total = items.reduce((sum, _, index) => sum + Math.max(weights[index] ?? 0, 0), 0);
    if (!(total > 0)) throw new Error('At least one item must have a weight above 0');
    let rest = this.next() * total;
    let last = 0;
    for (let index = 0; index < items.length; index++) {
      const weight = Math.max(weights[index] ?? 0, 0);
      if (weight === 0) continue;
      last = index;
      rest -= weight;
      if (rest < 0) break;
    }
    return items[last]!;
  }

  shuffle<T>(items: readonly T[]): T[] {
    const list = [...items];
    for (let last = list.length - 1; last > 0; last--) {
      const other = Math.floor(this.next() * (last + 1));
      [list[last], list[other]] = [list[other]!, list[last]!];
    }
    return list;
  }

  direction(): Vec2 {
    const angle = this.next() * 2 * Math.PI;
    return { x: Math.cos(angle), y: Math.sin(angle) };
  }

  inCircle(radius: number): Vec2 {
    const { x, y } = this.direction();
    const distance = Math.sqrt(this.next()) * radius;
    return { x: x * distance, y: y * distance };
  }
}

/** The game's random numbers. They are different in each run unless `Random.seed` is set. */
export const Random: RandomSource & { create(seed: number): RandomSource } = Object.assign(
  new Source(Math.random()),
  { create: (seed: number): RandomSource => new Source(seed) },
);
