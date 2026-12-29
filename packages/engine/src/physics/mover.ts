import { mover as field, moverFlag } from '@triangle/box2d';
import type { Vec2 } from '../math.ts';
import type { BodyStore } from './body-store.ts';
import type { PhysicsBody } from './body.ts';
import { finite, length, notNegative } from './checks.ts';
import type { Body, Mover, MoverDef } from './types.ts';

/** Seconds in which a mover passes the platform that it drops through. */
const DROP_TIME = 0.3;

export class WorldMover<T> implements Mover<T> {
  readonly #bodies: BodyStore<T>;
  readonly #radius: number;
  readonly #halfLength: number;
  readonly #minGroundNormal: number;
  readonly #snap: number;
  readonly #collidesWith: readonly string[] | undefined;
  #flags = 0;
  #ground: PhysicsBody<T> | null = null;
  #groundNormal: Readonly<Vec2> = { x: 0, y: 0 };
  #dropped: PhysicsBody<T> | null = null;
  #dropTime = 0;

  constructor(bodies: BodyStore<T>, def: MoverDef) {
    this.#bodies = bodies;
    this.#radius = length(def.radius ?? 0.4, 'radius');
    const height = length(def.height ?? 1.6, 'height');
    if (height < 2 * this.#radius) {
      throw new RangeError(
        `height includes the round ends, so it must be at least twice the radius ` +
          `(${2 * this.#radius}), but is ${height}.`,
      );
    }
    this.#halfLength = height / 2 - this.#radius;
    const maxSlope = notNegative(def.maxSlope ?? 0.8, 'maxSlope');
    if (maxSlope >= Math.PI / 2) {
      throw new RangeError(`maxSlope must be below ${Math.PI / 2}, which is a wall, but is ${maxSlope}.`);
    }
    this.#minGroundNormal = Math.cos(maxSlope);
    this.#snap = notNegative(def.snap ?? 0.1, 'snap');
    this.#collidesWith = def.collidesWith;
  }

  get grounded(): boolean {
    return (this.#flags & moverFlag.grounded) !== 0;
  }

  get onWall(): boolean {
    return (this.#flags & moverFlag.onWall) !== 0;
  }

  get onCeiling(): boolean {
    return (this.#flags & moverFlag.onCeiling) !== 0;
  }

  get ground(): T | null {
    return this.#ground?.alive ? this.#ground.owner : null;
  }

  get groundNormal(): Readonly<Vec2> {
    return this.#groundNormal;
  }

  move(position: Vec2, velocity: Vec2, dt: number, ignore: Body<T> | null = null): void {
    finite(velocity.x, 'velocity.x');
    finite(velocity.y, 'velocity.y');
    if (!(finite(dt, 'dt') > 0)) throw new RangeError(`dt must be above 0 seconds, but is ${dt}.`);
    const bodies = this.#bodies;
    if (!bodies.alive) return;
    const { box2d, world, categories } = bodies;
    this.#dropTime -= dt;
    if (this.#dropTime <= 0 || !this.#dropped?.alive) this.#dropped = null;

    const { low, high } = categories.find(this.#collidesWith, 'collidesWith');
    const start = box2d.api.getMover() / 4;
    const { floats, integers } = box2d;
    floats[start + field.radius] = this.#radius;
    floats[start + field.halfLength] = this.#halfLength;
    floats[start + field.minGroundNormal] = this.#minGroundNormal;
    floats[start + field.snap] = this.#snap;
    integers[start + field.droppedSlot] = this.#dropped?.slot ?? -1;
    floats[start + field.x] = finite(position.x, 'x');
    floats[start + field.y] = finite(position.y, 'y');
    floats[start + field.velocityX] = velocity.x;
    floats[start + field.velocityY] = velocity.y;
    integers[start + field.flags] = this.#flags;
    integers[start + field.groundSlot] = this.#ground?.alive ? this.#ground.slot : -1;
    floats[start + field.groundNormalX] = this.#groundNormal.x;
    floats[start + field.groundNormalY] = this.#groundNormal.y;

    box2d.api.defineFilter(low, high, ignore?.alive ? (ignore as PhysicsBody<T>).slot : -1, 0);
    box2d.api.moveMover(world, dt);

    // The call can have made new arrays.
    const after = box2d.floats;
    position.x = after[start + field.x]!;
    position.y = after[start + field.y]!;
    velocity.x = after[start + field.velocityX]!;
    velocity.y = after[start + field.velocityY]!;
    this.#flags = box2d.integers[start + field.flags]!;
    const ground = box2d.integers[start + field.groundSlot]!;
    this.#ground = ground < 0 ? null : bodies.get(ground);
    this.#groundNormal = {
      x: after[start + field.groundNormalX]!,
      y: after[start + field.groundNormalY]!,
    };
    if (this.#ground !== null) this.#dropped = null;
  }

  dropThrough(): void {
    if (this.#ground === null) return;
    this.#dropped = this.#ground;
    this.#dropTime = DROP_TIME;
    this.#flags = 0;
    this.#ground = null;
    this.#groundNormal = { x: 0, y: 0 };
  }
}
