import { Random } from './random.ts';

export interface NoiseOptions {
  /** Default 0. */
  readonly seed?: number;
  /** Default `simplex`. `cells` looks like stones or scales. */
  readonly kind?: 'simplex' | 'value' | 'cells';
  /** How many bumps there are per unit. Default 1. */
  readonly frequency?: number;
  /** Layers of finer and finer detail. Default 1. */
  readonly octaves?: number;
}

/** From a square grid to one of triangles, and back. */
const SKEW = (Math.sqrt(3) - 1) / 2;
const UNSKEW = (3 - Math.sqrt(3)) / 6;

/** Random but smooth values, for terrain, wind or a flickering light. */
export class Noise {
  readonly #table: Uint8Array;
  readonly #layer: (x: number, y: number) => number;
  readonly #frequency: number;
  readonly #octaves: number;

  constructor({ seed = 0, kind = 'simplex', frequency = 1, octaves = 1 }: NoiseOptions = {}) {
    const order = Random.create(seed).shuffle(Array.from({ length: 256 }, (_, index) => index));
    this.#table = Uint8Array.from([...order, ...order]);
    this.#layer = { simplex: this.#simplex, value: this.#value, cells: this.#cells }[kind];
    if (this.#layer === undefined) throw new Error(`"${kind}" is no kind of noise. Use simplex, value or cells`);
    this.#frequency = frequency;
    this.#octaves = Math.max(Math.round(octaves), 1);
  }

  /** The value at a point, -1 to 1. */
  at(x: number, y = 0): number {
    let sum = 0;
    let total = 0;
    let scale = this.#frequency;
    let weight = 1;
    for (let octave = 0; octave < this.#octaves; octave++) {
      // Without the shift, the layers would all have a bump at (0, 0).
      sum += this.#layer(x * scale + octave * 17.3, y * scale - octave * 9.1) * weight;
      total += weight;
      weight /= 2;
      scale *= 2;
    }
    return sum / total;
  }

  #hash(x: number, y: number): number {
    return this.#table[this.#table[x & 255]! + (y & 255)]!;
  }

  readonly #value = (x: number, y: number): number => {
    const left = Math.floor(x);
    const top = Math.floor(y);
    const smooth = (t: number): number => t * t * (3 - 2 * t);
    const across = smooth(x - left);
    const row = (line: number): number => {
      const from = this.#hash(left, line);
      return from + (this.#hash(left + 1, line) - from) * across;
    };
    const upper = row(top);
    return ((upper + (row(top + 1) - upper) * smooth(y - top)) / 255) * 2 - 1;
  };

  /** How near the nearest of some scattered points is. */
  readonly #cells = (x: number, y: number): number => {
    const column = Math.floor(x);
    const line = Math.floor(y);
    let nearest = Infinity;
    for (let i = column - 1; i <= column + 1; i++) {
      for (let j = line - 1; j <= line + 1; j++) {
        const hash = this.#hash(i, j);
        const dx = i + hash / 256 - x;
        const dy = j + this.#hash(hash, i ^ j) / 256 - y;
        nearest = Math.min(nearest, dx * dx + dy * dy);
      }
    }
    return Math.min(Math.sqrt(nearest), 1) * 2 - 1;
  };

  readonly #simplex = (x: number, y: number): number => {
    const skew = (x + y) * SKEW;
    const i = Math.floor(x + skew);
    const j = Math.floor(y + skew);
    const unskew = (i + j) * UNSKEW;
    const x0 = x - i + unskew;
    const y0 = y - j + unskew;
    const stepX = x0 > y0 ? 1 : 0;
    const stepY = 1 - stepX;
    // Each corner of the triangle around the point adds a slope that fades with the distance.
    const corner = (dx: number, dy: number, hash: number): number => {
      const near = 0.5 - dx * dx - dy * dy;
      if (near <= 0) return 0;
      const angle = (hash / 256) * 2 * Math.PI;
      return near ** 4 * (Math.cos(angle) * dx + Math.sin(angle) * dy);
    };
    const sum =
      corner(x0, y0, this.#hash(i, j)) +
      corner(x0 - stepX + UNSKEW, y0 - stepY + UNSKEW, this.#hash(i + stepX, j + stepY)) +
      corner(x0 - 1 + 2 * UNSKEW, y0 - 1 + 2 * UNSKEW, this.#hash(i + 1, j + 1));
    return Math.min(Math.max(sum * 99.2, -1), 1);
  };
}
