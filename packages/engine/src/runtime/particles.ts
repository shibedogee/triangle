import { colorAt } from '../color.ts';
import { type Ramp, rampAt } from '../math.ts';
import type { BlendMode, Texture } from '../render/types.ts';
import { type Affine, IDENTITY } from './affine.ts';
import type { DrawList } from './draw-list.ts';
import { arrayOf, boolean, byKind, type Check, color, fraction, integer, notNegative, number, object, oneOf, optional, pair, type Place, positive, text } from './files/check.ts';
import type { NodeState } from './node-state.ts';
import type { NodeContext, PartHooks, Visual } from './parts.ts';
import { MeshBuilder, packColor } from './quads.ts';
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
  /** The most that exist at a time. Default 500. */
  readonly max?: number;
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

export const checkParticles = object<ParticlesDef>({
  texture: optional((value, at) => (Array.isArray(value) ? arrayOf(text, 1) : text)(value, at)),
  active: optional(boolean),
  rate: optional(notNegative),
  burst: optional(integer(0, Infinity)),
  max: optional(integer(1, 100_000)),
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

/** How many numbers there are for each particle, and which is where. */
const FIELDS = 9;
const X = 0;
const Y = 1;
const VELOCITY_X = 2;
const VELOCITY_Y = 3;
const TURN = 4;
const SPIN = 5;
const AGE = 6;
const LIFE = 7;
const PICTURE = 8;

/** Not `Random`, whose numbers scripts want to be the same each time for the same seed. */
const pick = (spread: Spread): number =>
  typeof spread === 'number' ? spread : spread[0] + (spread[1] - spread[0]) * Math.random();

/** Sends out many small pictures: dust, sparks, rain. */
export class Particles implements Visual, PartHooks {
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
  /** One for each image, because a mesh has only one. */
  readonly #meshes: readonly MeshBuilder[];
  readonly #textures: readonly Texture[];
  readonly #finished = new Signal();
  #data = new Float32Array(16 * FIELDS);
  #count = 0;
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
  #isBuilt = false;

  constructor(owner: NodeState, textures: readonly Texture[], def: ParticlesDef) {
    this.#owner = owner;
    this.#textures = textures;
    this.#meshes = textures.map(() => new MeshBuilder(false, true));
    this.#max = def.max ?? 500;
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
    return this.#count;
  }

  /** Sends out this many at once, also while it isn't active. */
  burst(count: number): void {
    const at = this.#inWorld ? worldMatrix(this.#owner) : IDENTITY;
    for (let i = 0; i < count; i++) this.#send(at, at.tx, at.ty, 0);
  }

  /** Takes all particles away at once. */
  clear(): void {
    this.#count = 0;
    this.#isBuilt = false;
  }

  /** Called when it sends out no more, because its time is over or it was stopped, and the last one is gone. */
  onFinish(listener: () => void): Unsubscribe {
    return this.#finished.on(listener);
  }

  /** `age` is how long ago it came to life. */
  #send(at: Readonly<Affine>, x: number, y: number, age: number): void {
    if (this.#count >= this.#max) return;
    const start = this.#count * FIELDS;
    if (start + FIELDS > this.#data.length) {
      const larger = new Float32Array(this.#data.length * 2);
      larger.set(this.#data);
      this.#data = larger;
    }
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
    const directionX = at.a * Math.cos(angle) + at.c * Math.sin(angle);
    const directionY = at.b * Math.cos(angle) + at.d * Math.sin(angle);
    const speed = pick(this.speed) / (Math.hypot(directionX, directionY) || 1);
    const data = this.#data;
    data[start + X] = x + at.a * offsetX + at.c * offsetY;
    data[start + Y] = y + at.b * offsetX + at.d * offsetY;
    data[start + VELOCITY_X] = directionX * speed;
    data[start + VELOCITY_Y] = directionY * speed;
    data[start + SPIN] = pick(this.spin);
    // Those that turn also start at different angles, so that they don't all look the same.
    data[start + TURN] = data[start + SPIN] === 0 ? 0 : Math.random() * 2 * Math.PI;
    data[start + AGE] = 0;
    data[start + LIFE] = pick(this.lifetime);
    data[start + PICTURE] = Math.floor(Math.random() * this.#textures.length);
    this.#count += 1;
    this.#hasSent = true;
    this.#isBuilt = false;
    if (age > 0) this.#move(start, age);
  }

  #move(start: number, dt: number): void {
    const data = this.#data;
    const { x: ax, y: ay } = this.acceleration;
    data[start + X]! += (data[start + VELOCITY_X]! + (ax * dt) / 2) * dt;
    data[start + Y]! += (data[start + VELOCITY_Y]! + (ay * dt) / 2) * dt;
    data[start + VELOCITY_X]! += ax * dt;
    data[start + VELOCITY_Y]! += ay * dt;
    data[start + TURN]! += data[start + SPIN]! * dt;
    data[start + AGE]! += dt;
  }

  tick(dt: number): void {
    this.#isBuilt = false;
    this.#moveAll(dt);
    if (this.#active) this.#sendNew(dt);
    if (this.#burst > 0) {
      this.burst(this.#burst);
      this.#burst = 0;
    }
    const isOver = !this.#active || this.rate === 0;
    if (!isOver || this.#count > 0 || !this.#hasSent) return;
    this.#hasSent = false;
    this.#finished.emit();
    if (this.#destroyWhenDone) this.#owner.node.destroy();
  }

  /** Moves all that exist and drops those whose life is over. The others keep their order. */
  #moveAll(dt: number): void {
    const data = this.#data;
    let kept = 0;
    for (let index = 0; index < this.#count; index++) {
      const start = index * FIELDS;
      this.#move(start, dt);
      if (data[start + AGE]! >= data[start + LIFE]!) continue;
      if (kept !== index) data.copyWithin(kept * FIELDS, start, start + FIELDS);
      kept += 1;
    }
    this.#count = kept;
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
    if (!this.#isBuilt) this.#build();
    for (const mesh of this.#meshes) {
      list.mesh(mesh, this.#inWorld ? IDENTITY : at, z, 0xffffff, 1, this.blend);
    }
  }

  #build(): void {
    this.#isBuilt = true;
    const data = this.#data;
    this.#meshes.forEach((mesh, index) => mesh.begin(this.#textures[index]!));
    const frames = this.#textures.map(({ width, height }) => ({ x: 0, y: 0, width, height }));
    for (let index = 0; index < this.#count; index++) {
      const start = index * FIELDS;
      const age = data[start + AGE]! / data[start + LIFE]!;
      const picture = data[start + PICTURE]!;
      const frame = frames[picture]!;
      const size = rampAt(this.size, age);
      // The longer side has the size.
      const scale = size / Math.max(frame.width, frame.height);
      const width = frame.width * scale;
      const height = frame.height * scale;
      const turn = data[start + TURN]!;
      const cos = turn === 0 ? 1 : Math.cos(turn);
      const sin = turn === 0 ? 0 : Math.sin(turn);
      this.#meshes[picture]!.quad(
        width * cos, width * sin, -height * sin, height * cos,
        data[start + X]! - (width * cos - height * sin) / 2,
        data[start + Y]! - (width * sin + height * cos) / 2,
        frame,
        packColor(colorAt(this.color, age), rampAt(this.alpha, age)),
      );
    }
    for (const mesh of this.#meshes) mesh.end();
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
  if (def.acceleration) [particles.acceleration.x, particles.acceleration.y] = def.acceleration;
  return particles;
}
