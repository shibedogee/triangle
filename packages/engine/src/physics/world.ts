import { contactEvent, contactFlag, hitEvent, type Box2D } from '@triangle/box2d';
import type { Vec2 } from '../math.ts';
import { BodyStore } from './body-store.ts';
import type { PhysicsBody } from './body.ts';
import { finite, notNegative } from './checks.ts';
import { JointStore } from './joints.ts';
import { WorldMover } from './mover.ts';
import { Queries } from './queries.ts';
import type {
  Body,
  BodyDef,
  Contact,
  ExplosionDef,
  Joint,
  JointDef,
  Mover,
  MoverDef,
  OutlineTarget,
  PhysicsStats,
  PhysicsWorld,
  PhysicsWorldOptions,
  Pose,
  QueryFilter,
  RayHit,
  ShapeGeometry,
} from './types.ts';

const outlineColors = {
  static: 0x5fd38d,
  kinematic: 0x5fa8ff,
  dynamic: 0xff8a5c,
  sleeping: 0x9aa0a6,
  trigger: 0xffd166,
};

export class World<T> implements PhysicsWorld<T> {
  readonly stats: PhysicsStats = { bodies: 0, awake: 0, contacts: 0, stepMs: 0 };
  readonly gravity: Vec2;
  paused = false;
  readonly #subSteps: number;
  readonly #bodies: BodyStore<T>;
  readonly #joints: JointStore<T>;
  readonly #queries: Queries<T>;
  #hitSpeed = 1;
  #isDispatching = false;

  constructor(box2d: Box2D, options: PhysicsWorldOptions = {}) {
    const [gravityX, gravityY] = options.gravity ?? [0, 9.81];
    finite(gravityX, 'gravity[0]');
    finite(gravityY, 'gravity[1]');
    this.#subSteps = options.subSteps ?? 4;
    if (!Number.isInteger(this.#subSteps) || this.#subSteps < 1) {
      throw new RangeError(
        `subSteps must be a whole number of 1 or more, but is ${this.#subSteps}.`,
      );
    }

    const world = box2d.api.createWorld(gravityX, gravityY);
    if (world === 0) {
      throw new Error('There are 128 physics worlds already. Destroy those you no longer use.');
    }
    box2d.api.setHitSpeed(world, this.#hitSpeed);
    const bodies = new BodyStore<T>(box2d, world);
    this.#bodies = bodies;
    this.#joints = new JointStore(bodies);
    this.#queries = new Queries(bodies);
    this.gravity = new Gravity(gravityX, gravityY, (x, y) => {
      if (bodies.alive) box2d.api.setGravity(world, x, y);
    });
  }

  get hitSpeed(): number {
    return this.#hitSpeed;
  }

  set hitSpeed(value: number) {
    this.#hitSpeed = notNegative(value, 'hitSpeed');
    const { box2d, world, alive } = this.#bodies;
    if (alive) box2d.api.setHitSpeed(world, value);
  }

  createBody(def: BodyDef, owner: T, pose: Partial<Pose> = {}): Body<T> {
    const body = this.#bodies.create(def, owner, pose);
    this.stats.bodies = this.#bodies.count;
    return body;
  }

  adopt(body: Body<T>): void {
    const moved = body as PhysicsBody<T>;
    if (!moved.alive || moved.store === this.#bodies || !this.#bodies.alive) return;
    const { rotation, position } = moved;
    const pose = { x: position.x, y: position.y, rotation };
    moved.store.remove(moved);
    this.#bodies.add(moved, pose);
    this.stats.bodies = this.#bodies.count;
  }

  createMover(def: MoverDef): Mover<T> {
    return new WorldMover(this.#bodies, def);
  }

  join(def: JointDef<Body<T>>): Joint<T> {
    return this.#joints.create(def as JointDef<PhysicsBody<T>>);
  }

  step(dt: number): void {
    const bodies = this.#bodies;
    if (!bodies.alive) return;
    if (this.#isDispatching) {
      throw new Error("A contact listener can't call step(): the last step isn't done yet.");
    }
    if (!(Math.fround(finite(dt, 'dt')) > 0)) {
      throw new RangeError(`dt must be above 0 seconds, but is ${dt}.`);
    }

    const { box2d, world } = bodies;
    const start = performance.now();
    bodies.recycleSlots();
    bodies.stepSeconds = dt;
    const eventCount = box2d.api.step(world, dt, this.#subSteps);
    this.stats.stepMs = performance.now() - start;
    this.stats.bodies = bodies.count;
    this.stats.awake = box2d.api.getAwakeCount(world);
    this.stats.contacts = box2d.api.getTouchingCount(world);

    const errors: unknown[] = [];
    this.#isDispatching = true;
    this.#countContacts(eventCount);
    this.#dispatchContacts(eventCount, errors);
    this.#dispatchHits(errors);
    if (bodies.alive) this.#joints.breakStrained(errors);
    this.#isDispatching = false;
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) {
      throw new AggregateError(errors, `${errors.length} physics listeners threw an error.`);
    }
  }

  raycast(
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    filter?: QueryFilter<Body<T>>,
  ): RayHit<T> | null {
    return this.#queries.castRay(fromX, fromY, toX, toY, filter, false)[0] ?? null;
  }

  raycastAll(
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    filter?: QueryFilter<Body<T>>,
  ): RayHit<T>[] {
    return this.#queries.castRay(fromX, fromY, toX, toY, filter, true);
  }

  castShape(
    shape: ShapeGeometry,
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    filter?: QueryFilter<Body<T>>,
  ): RayHit<T> | null {
    return this.#queries.castShape(shape, fromX, fromY, toX, toY, filter);
  }

  nodesAt(x: number, y: number, filter?: QueryFilter<Body<T>>): T[] {
    return this.#queries.overlap(null, x, y, filter);
  }

  nodesInCircle(x: number, y: number, radius: number, filter?: QueryFilter<Body<T>>): T[] {
    return this.#queries.overlap({ kind: 'circle', radius }, x, y, filter);
  }

  nodesInBox(x: number, y: number, width: number, height: number, filter?: QueryFilter<Body<T>>): T[] {
    return this.#queries.overlap({ kind: 'box', width, height }, x, y, filter);
  }

  explode(def: ExplosionDef): void {
    this.#queries.explode(def);
  }

  draw(target: OutlineTarget, lineWidth: number): void {
    for (const body of this.#bodies) {
      const { type, awake, rotation, shapes } = body;
      const { x, y } = body.position;
      const cos = Math.cos(rotation);
      const sin = Math.sin(rotation);
      const color = outlineColors[type === 'dynamic' && !awake ? 'sleeping' : type];
      for (const shape of shapes) {
        const points = shape.debugLine.map((point) => ({
          x: x + point.x * cos - point.y * sin,
          y: y + point.x * sin + point.y * cos,
        }));
        target.line(points, { stroke: shape.trigger ? outlineColors.trigger : color, lineWidth });
      }
    }
  }

  destroy(): void {
    const { box2d, world, alive } = this.#bodies;
    if (!alive) return;
    this.#bodies.detachAll();
    box2d.api.destroyWorld(world);
    Object.assign(this.stats, { bodies: 0, awake: 0, contacts: 0, stepMs: 0 });
  }

  /** Brings `touching` up to date for all bodies before the first listener looks at it. */
  #countContacts(count: number): void {
    const { box2d, world } = this.#bodies;
    const { integers } = box2d;
    const first = box2d.api.getContactEvents(world) / 4;
    for (let i = 0; i < count; i++) {
      const index = first + i * contactEvent.size;
      const slotA = integers[index + contactEvent.slotA]!;
      const slotB = integers[index + contactEvent.slotB]!;
      const bodyA = this.#bodies.get(slotA);
      const bodyB = this.#bodies.get(slotB);
      const change = (integers[index + contactEvent.flags]! & contactFlag.began) !== 0 ? 1 : -1;
      if (this.#bodies.isHere(bodyA, slotA)) addTouch(bodyA.touched, bodyB, change);
      if (this.#bodies.isHere(bodyB, slotB)) addTouch(bodyB.touched, bodyA, change);
    }
  }

  #dispatchContacts(count: number, errors: unknown[]): void {
    if (count === 0) return;
    const bodies = this.#bodies;
    const { box2d, world } = bodies;
    // The events stay in place until the next step. The arrays that show them do not: a listener
    // can create bodies, which can grow the memory.
    const first = box2d.api.getContactEvents(world) / 4;

    // A listener can also destroy the world.
    for (let i = 0; i < count && bodies.alive; i++) {
      const index = first + i * contactEvent.size;
      const { floats, integers } = box2d;
      const flags = integers[index + contactEvent.flags]!;
      const event = (flags & contactFlag.began) !== 0 ? 'contactListeners' : 'contactEndListeners';
      if (
        bodies.get(integers[index + contactEvent.slotA]!)[event].isEmpty &&
        bodies.get(integers[index + contactEvent.slotB]!)[event].isEmpty
      ) {
        continue;
      }
      const pair = this.#readPair(integers.subarray(index, index + 4));
      const x = floats[index + contactEvent.normalX]!;
      const y = floats[index + contactEvent.normalY]!;
      const isTrigger = (flags & contactFlag.isSensor) !== 0;

      for (const { body, other, shape, otherShape, sign } of pair) {
        if (body[event].isEmpty) continue;
        const contact = makeContact(other, shape, otherShape, x * sign, y * sign, isTrigger);
        body[event].call(body, errors, other.owner, contact);
      }
    }
  }

  #dispatchHits(errors: unknown[]): void {
    const bodies = this.#bodies;
    if (!bodies.alive) return;
    const { box2d, world } = bodies;
    const count = box2d.api.getHitCount(world);
    const first = box2d.api.getHitEvents(world) / 4;
    for (let i = 0; i < count && bodies.alive; i++) {
      const index = first + i * hitEvent.size;
      const { floats, integers } = box2d;
      const pair = this.#readPair(integers.subarray(index, index + 4));
      const x = floats[index + hitEvent.normalX]!;
      const y = floats[index + hitEvent.normalY]!;
      const point = { x: floats[index + hitEvent.x]!, y: floats[index + hitEvent.y]! };
      const speed = floats[index + hitEvent.speed]!;

      for (const { body, other, shape, otherShape, sign } of pair) {
        if (body.hitListeners.isEmpty) continue;
        const contact = makeContact(other, shape, otherShape, x * sign, y * sign, false);
        body.hitListeners.call(body, errors, other.owner, { ...contact, point, speed });
      }
    }
  }

  /** The two sides of an event. A body that went to another world is left out. */
  #readPair([slotA, shapeA, slotB, shapeB]: ArrayLike<number> & Iterable<number>): Side<T>[] {
    const bodyA = this.#bodies.get(slotA!);
    const bodyB = this.#bodies.get(slotB!);
    const a = bodyA.indexOfShape(shapeA!);
    const b = bodyB.indexOfShape(shapeB!);
    const sides: Side<T>[] = [
      { body: bodyA, other: bodyB, shape: a, otherShape: b, sign: 1 },
      { body: bodyB, other: bodyA, shape: b, otherShape: a, sign: -1 },
    ];
    return sides.filter(({ body }) => body.store === this.#bodies);
  }
}

interface Side<T> {
  readonly body: PhysicsBody<T>;
  readonly other: PhysicsBody<T>;
  readonly shape: number;
  readonly otherShape: number;
  readonly sign: 1 | -1;
}

function addTouch<T>(touched: Map<PhysicsBody<T>, number>, body: PhysicsBody<T>, change: number): void {
  const count = (touched.get(body) ?? 0) + change;
  if (count > 0) touched.set(body, count);
  else touched.delete(body);
}

function makeContact<T>(
  otherBody: PhysicsBody<T>,
  shape: number,
  otherShape: number,
  normalX: number,
  normalY: number,
  isTrigger: boolean,
): Contact<T> {
  // Without the sum, a zero could be a negative one.
  const normal = { x: normalX + 0, y: normalY + 0 };
  return { other: otherBody.owner, otherBody, shape, otherShape, normal, isTrigger };
}

class Gravity implements Vec2 {
  #x: number;
  #y: number;
  readonly #apply: (x: number, y: number) => void;

  constructor(x: number, y: number, apply: (x: number, y: number) => void) {
    this.#x = x;
    this.#y = y;
    this.#apply = apply;
  }

  get x(): number {
    return this.#x;
  }

  set x(value: number) {
    this.#x = finite(value, 'gravity.x');
    this.#apply(this.#x, this.#y);
  }

  get y(): number {
    return this.#y;
  }

  set y(value: number) {
    this.#y = finite(value, 'gravity.y');
    this.#apply(this.#x, this.#y);
  }
}
