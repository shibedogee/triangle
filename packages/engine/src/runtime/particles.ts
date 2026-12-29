import type { Ramp } from '../math.ts';
import type { BlendMode, Texture } from '../render/types.ts';
import { type Affine, IDENTITY } from './affine.ts';
import type { DrawList } from './draw-list.ts';
import { arrayOf, boolean, byKind, type Check, color, fraction, integer, notNegative, number, object, oneOf, optional, pair, type Place, positive, text } from './files/check.ts';
import type { NodeState } from './node-state.ts';
import type { NodeContext, PartHooks, Visual } from './parts.ts';
import { FieldParticles } from './particle-field.ts';
import { QuadParticles } from './particle-quads.ts';
import type { ParticleLook, ParticleStore } from './particle-store.ts';
import { Signal, type Unsubscribe } from './signal.ts';
import { checkBlend } from './sprite.ts';
import { parseColors, rampOf } from './trail.ts';
import { worldMatrix } from './transform.ts';

/** One number for all, or a different one between two for each. */
export type Spread = number | readonly [min: number, max: number];

/** Where new particles appear, in meters around the node. */
export type EmitterShape =
  | { readonly kind: 'point' }
  | { readonly kind: 'circle'; readonly radius: number; readonly edgeOnly?: boolean }
  | { readonly kind: 'box'; readonly width: number; readonly height: number };

export interface ParticlesDef {
  /** One image, or several to choose from. Default a soft dot. */
  readonly texture?: string | readonly string[];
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
  /** Destroys the node when the last particle is gone. Default false. */
  readonly destroyWhenDone?: boolean;
  /** Default a point. */
  readonly shape?: EmitterShape;
  /** Seconds that each particle lives. Default 1. */
  readonly lifetime?: Spread;
  /** m/s at the start. Default 1. */
  readonly speed?: Spread;
  /** Radians, from the right side of the node. The default, [0, 2π], is every direction. */
  readonly angle?: Spread;
  /** m/s². Default [0, 0]. */
  readonly acceleration?: readonly [x: number, y: number];
  /** Radians per second. Default 0. */
  readonly spin?: Spread;
  /** Meters over the life. Default 0.2. */
  readonly size?: Ramp;
  /** `#RRGGBB` over the life. Default white. */
  readonly color?: string | readonly string[];
  /** 0 to 1 over the life. Default [1, 0]. */
  readonly alpha?: Ramp;
  /** Default `normal`. */
  readonly blend?: BlendMode;
  /** Whether particles stay behind or move with the node. Default `world`. */
  readonly space?: 'world' | 'node';
}

const spreadOf = (check: Check): Check => {
  const both = pair(check);
  return (value, at) => (Array.isArray(value) ? both : check)(value, at);
};

const kind = text;

const checkFields = object<ParticlesDef>({
  texture: optional((value, at) => (Array.isArray(value) ? arrayOf(text, 1) : text)(value, at)),
  active: optional(boolean),
  rate: optional(notNegative),
  burst: optional(integer(0, Infinity)),
  max: optional(integer(1, 1_000_000)),
  gpu: optional(boolean),
  duration: optional(notNegative),
  destroyWhenDone: optional(boolean),
  shape: optional(
    byKind({
      point: object<EmitterShape & { kind: 'point' }>({ kind }),
      circle: object<EmitterShape & { kind: 'circle' }>({ kind, radius: notNegative, edgeOnly: optional(boolean) }),
      box: object<EmitterShape & { kind: 'box' }>({ kind, width: notNegative, height: notNegative }),
    }),
  ),
  lifetime: optional(spreadOf(positive)),
  speed: optional(spreadOf(number)),
  angle: optional(spreadOf(number)),
  acceleration: optional(pair(number)),
  spin: optional(spreadOf(number)),
  size: optional(rampOf(notNegative)),
  color: optional(rampOf(color)),
  alpha: optional(rampOf(fraction)),
  blend: optional(checkBlend),
  space: optional(oneOf('world', 'node')),
});

export const checkParticles: Check = (value, at) => {
  checkFields(value, at);
  const { max = 0, gpu = false } = value as ParticlesDef;
  if (!gpu && max > 100_000) at.key('max').fail('can be up to 100000, and up to 1000000 with "gpu": true');
};

/** Not `Random`, whose numbers scripts want to be the same each time for the same seed. */
const pick = (spread: Spread): number =>
  typeof spread === 'number' ? spread : spread[0] + (spread[1] - spread[0]) * Math.random();

/** Sends out many small pictures: dust, sparks, rain. */
export class Particles implements Visual, PartHooks, ParticleLook {
  rate = 20;
  speed: Spread = 1;
  /** Radians, from the right side of the node. */
  angle: Spread = [0, 2 * Math.PI];
  lifetime: Spread = 1;
  size: Ramp = 0.2;
  color: number | readonly number[] = 0xffffff;
  alpha: Ramp = [1, 0];
  spin: Spread = 0;
  blend: BlendMode = 'normal';
  shape: EmitterShape = { kind: 'point' };
  /** m/s². */
  readonly acceleration = { x: 0, y: 0 };
  /** They can be anywhere. */
  readonly bounds = null;

  readonly #owner: NodeState;
  readonly #max: number;
  readonly #duration: number;
  readonly #inWorld: boolean;
  readonly #destroyWhenDone: boolean;
  readonly #store: ParticleStore;
  readonly #pictures: number;
  readonly #finished = new Signal();
  #active = true;
  /** Seconds since it was turned on. */
  #elapsed = 0;
  /** Parts of particles that are still to be sent out. */
  #owed = 0;
  #burst: number;
  /** Whether there was a particle since it was last finished. */
  #hasSent = false;
  /** Where the node was in the last frame, so that fast ones leave no gaps. */
  #lastX = NaN;
  #lastY = NaN;

  constructor(owner: NodeState, textures: readonly Texture[], def: ParticlesDef) {
    this.#owner = owner;
    this.#pictures = textures.length;
    this.#max = def.max ?? 500;
    if (def.acceleration) [this.acceleration.x, this.acceleration.y] = def.acceleration;
    this.#store = def.gpu ? new FieldParticles(textures, this.#max, this) : new QuadParticles(textures, this);
    this.#duration = def.duration ?? Infinity;
    this.#inWorld = def.space !== 'node';
    this.#destroyWhenDone = def.destroyWhenDone ?? false;
    this.#burst = def.burst ?? 0;
    this.#active = def.active ?? true;
  }

  /** False stops new ones. Those that exist live on. */
  get active(): boolean {
    return this.#active;
  }

  /** Turning it on again starts `duration` anew. */
  set active(active: boolean) {
    if (active && !this.#active) this.#elapsed = 0;
    this.#active = active;
  }

  /** How many exist now. */
  get count(): number {
    return this.#store.count;
  }

  /** Sends out this many at once, also while it isn't active. */
  burst(count: number): void {
    const at = this.#inWorld ? worldMatrix(this.#owner) : IDENTITY;
    for (let i = 0; i < count; i++) this.#send(at, at.tx, at.ty, 0);
  }

  /** Takes all particles away at once. */
  clear(): void {
    this.#store.clear();
  }

  /** Called when it sends out no more, because its time is over or it was stopped, and the last one is gone. */
  onFinish(listener: () => void): Unsubscribe {
    return this.#finished.on(listener);
  }

  /** `age` is how long ago it came to life. */
  #send(at: Readonly<Affine>, x: number, y: number, age: number): void {
    if (this.count >= this.#max) return;
    let offsetX = 0;
    let offsetY = 0;
    const { shape } = this;
    if (shape.kind === 'circle') {
      const angle = Math.random() * 2 * Math.PI;
      // The root spreads them evenly over the area.
      const distance = shape.radius * (shape.edgeOnly ? 1 : Math.sqrt(Math.random()));
      offsetX = Math.cos(angle) * distance;
      offsetY = Math.sin(angle) * distance;
    } else if (shape.kind === 'box') {
      offsetX = (Math.random() - 0.5) * shape.width;
      offsetY = (Math.random() - 0.5) * shape.height;
    }
    // Sizes stay the same when the node is scaled, but a mirrored node also mirrors directions.
    const angle = pick(this.angle);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const directionX = at.a * cos + at.c * sin;
    const directionY = at.b * cos + at.d * sin;
    const speed = pick(this.speed) / (Math.sqrt(directionX * directionX + directionY * directionY) || 1);
    const spin = pick(this.spin);
    this.#store.add(
      x + at.a * offsetX + at.c * offsetY,
      y + at.b * offsetX + at.d * offsetY,
      directionX * speed,
      directionY * speed,
      // Those that turn also start at different angles, so that they don't all look the same.
      spin === 0 ? 0 : Math.random() * 2 * Math.PI,
      spin,
      pick(this.lifetime),
      this.#pictures === 1 ? 0 : Math.floor(Math.random() * this.#pictures),
      age,
    );
    this.#hasSent = true;
  }

  tick(dt: number): void {
    this.#store.move(dt);
    if (this.#active) this.#sendNew(dt);
    if (this.#burst > 0) {
      this.burst(this.#burst);
      this.#burst = 0;
    }
    const isOver = !this.#active || this.rate === 0;
    if (!isOver || this.count > 0 || !this.#hasSent) return;
    this.#hasSent = false;
    this.#finished.emit();
    if (this.#destroyWhenDone) this.#owner.node.destroy();
  }

  #sendNew(dt: number): void {
    const time = Math.min(dt, this.#duration - this.#elapsed);
    this.#elapsed += dt;
    const at = this.#inWorld ? worldMatrix(this.#owner) : IDENTITY;
    const fromX = Number.isNaN(this.#lastX) ? at.tx : this.#lastX;
    const fromY = Number.isNaN(this.#lastY) ? at.ty : this.#lastY;
    this.#lastX = at.tx;
    this.#lastY = at.ty;
    if (time > 0) {
      this.#owed += Math.max(this.rate, 0) * time;
      const count = Math.floor(this.#owed);
      this.#owed -= count;
      // Spread over the time and the way since the last frame.
      for (let i = 0; i < Math.min(count, this.#max); i++) {
        const part = (i + 1) / count;
        this.#send(at, fromX + (at.tx - fromX) * part, fromY + (at.ty - fromY) * part, (1 - part) * time);
      }
    }
    if (this.#elapsed >= this.#duration) this.#active = false;
  }

  draw(list: DrawList, at: Readonly<Affine>, z: number): void {
    this.#store.draw(list, this.#inWorld ? IDENTITY : at, z);
  }
}

export function makeParticles(def: ParticlesDef, owner: NodeState, _at: Place, { assets }: NodeContext): Particles {
  const paths = def.texture === undefined ? [] : typeof def.texture === 'string' ? [def.texture] : def.texture;
  const textures = paths.length === 0 ? [assets.softDot] : paths.map((path) => assets.texture(path));
  const particles = new Particles(owner, textures, def);
  particles.rate = def.rate ?? 20;
  particles.speed = def.speed ?? 1;
  particles.angle = def.angle ?? [0, 2 * Math.PI];
  particles.lifetime = def.lifetime ?? 1;
  particles.size = def.size ?? 0.2;
  particles.spin = def.spin ?? 0;
  particles.color = parseColors(def.color ?? '#ffffff');
  particles.alpha = def.alpha ?? [1, 0];
  particles.blend = def.blend ?? 'normal';
  particles.shape = def.shape ?? { kind: 'point' };
  return particles;
}
