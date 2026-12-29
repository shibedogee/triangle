import type { AssetPath } from './names.js';
import type { BlendMode } from './graphics.js';
import type { Color, Ramp, Vec2 } from './math.js';
import type { Unsubscribe } from './events.js';

/** One number for all, or a different one between two for each. */
export type Spread = number | readonly [min: number, max: number];

/** Where new particles appear, in meters around the node. */
export type EmitterShape =
  | { readonly kind: 'point' }
  | { readonly kind: 'circle'; readonly radius: number; readonly edgeOnly?: boolean }
  | { readonly kind: 'box'; readonly width: number; readonly height: number };

/** What particles are made from. A `Ramp` goes over the life of each particle. */
export interface ParticlesDef {
  /** One image, or several to choose from. Default a soft dot. */
  readonly texture?: AssetPath | readonly AssetPath[];
  /** Whether it sends out particles from the start. Default true. */
  readonly active?: boolean;
  /** Particles per second. Default 20. */
  readonly rate?: number;
  /** Sends out this many at once at the start. Default 0. */
  readonly burst?: number;
  /** The most that exist at a time: up to 100,000, or 1,000,000 with `gpu`. Default 500. */
  readonly max?: number;
  /**
   * Whether the graphics card moves the particles, which makes many of them cheap: only new ones
   * take time in the game itself. They look the same. A change of `acceleration` by a script costs
   * more, and a ramp with more than 16 values is drawn a bit coarser. Default false.
   */
  readonly gpu?: boolean;
  /** Seconds that it sends out particles. Default no end. */
  readonly duration?: number;
  /** Destroys the node when the last particle is gone, for explosions. Default false. */
  readonly destroyWhenDone?: boolean;
  /** Default a point. */
  readonly shape?: EmitterShape;
  /** Seconds that each particle lives. Default 1. */
  readonly lifetime?: Spread;
  /** m/s at the start. Default 1. */
  readonly speed?: Spread;
  /** Radians, from the right side of the node. The default, [0, 2π], is every direction. */
  readonly angle?: Spread;
  /** m/s², such as [0, 9.81] to fall. Default [0, 0]. */
  readonly acceleration?: readonly [x: number, y: number];
  /** Radians per second. Default 0. */
  readonly spin?: Spread;
  /** Meters over the life. Default 0.2. */
  readonly size?: Ramp;
  /** `#RRGGBB` over the life. Default white. */
  readonly color?: string | readonly string[];
  /** 0 to 1 over the life. Default [1, 0]. */
  readonly alpha?: Ramp;
  /** Default `normal`. Use `add` for fire and sparks. */
  readonly blend?: BlendMode;
  /** Whether particles stay behind or move with the node. Default `world`. */
  readonly space?: 'world' | 'node';
}

/** Sends out many small pictures: dust, sparks, rain. */
export interface Particles {
  /** False stops new ones. Those that exist live on. */
  active: boolean;
  /** Particles per second. */
  rate: number;
  /** m/s at the start. */
  speed: Spread;
  /** Radians, from the right side of the node. */
  angle: Spread;
  /** Radians per second. */
  spin: Spread;
  /** m/s², such as (0, 9.81) to fall. */
  readonly acceleration: Vec2;
  /** Where new particles appear. */
  shape: EmitterShape;
  /** Seconds that each particle lives. */
  lifetime: Spread;
  /** Meters over the life. */
  size: Ramp;
  /** Over the life. */
  color: Color | readonly Color[];
  /** 0 to 1 over the life. */
  alpha: Ramp;
  /** How they are mixed with what is behind them. */
  blend: BlendMode;
  /** How many exist now. */
  readonly count: number;
  /** Sends out this many at once, also while it isn't active. */
  burst(count: number): void;
  /** Takes all particles away at once. */
  clear(): void;
  /** Called when `duration` is over and the last particle is gone. */
  onFinish(listener: () => void): Unsubscribe;
}
