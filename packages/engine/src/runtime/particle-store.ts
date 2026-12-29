import type { Ramp } from '../math.ts';
import type { BlendMode } from '../render/types.ts';
import type { Affine } from './affine.ts';
import type { DrawList } from './draw-list.ts';

/** How an emitter shows its particles. Scripts can change it at any time, also for those that exist. */
export interface ParticleLook {
  readonly size: Ramp;
  readonly color: number | readonly number[];
  readonly alpha: Ramp;
  readonly blend: BlendMode;
  /** m/s². */
  readonly acceleration: { readonly x: number; readonly y: number };
}

/** Keeps the particles of an emitter, moves and draws them. */
export interface ParticleStore {
  /** How many exist now. */
  readonly count: number;
  /** `age` is how many seconds ago it came to life, there and that fast. */
  add(
    x: number, y: number, velocityX: number, velocityY: number, turn: number, spin: number, life: number,
    picture: number, age: number,
  ): void;
  /** Lets time pass for all that exist, and drops those whose life is over. */
  move(dt: number): void;
  clear(): void;
  draw(list: DrawList, at: Readonly<Affine>, z: number): void;
}
