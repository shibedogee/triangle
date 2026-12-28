import { contactEvent, contactFlag, rayHit, type Box2D } from '@triangle/box2d';
import type { Vec2 } from '../math.ts';
import { BodyStore } from './body-store.ts';
import type { PhysicsBody } from './body.ts';
import { finite } from './checks.ts';
import type { ContactListeners } from './listeners.ts';
import type {
  Body,
  BodyDef,
  Contact,
  PhysicsStats,
  PhysicsWorld,
  PhysicsWorldOptions,
  Pose,
  RayHit,
} from './types.ts';

export class World<T> implements PhysicsWorld<T> {
  readonly stats: PhysicsStats = { bodies: 0, awake: 0, contacts: 0, stepMs: 0 };
  readonly gravity: Vec2;
  readonly #subSteps: number;
  readonly #bodies: BodyStore<T>;
  #alive = true;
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
    this.#bodies = new BodyStore(box2d, world);
    this.gravity = new Gravity(gravityX, gravityY, (x, y) => {
      if (this.#alive) box2d.api.setGravity(world, x, y);
    });
  }

  createBody(def: BodyDef, owner: T, pose: Partial<Pose> = {}): Body<T> {
    if (!this.#alive) return this.#bodies.createDetached(def, owner, pose);
    const body = this.#bodies.create(def, owner, pose);
    this.stats.bodies = this.#bodies.count;
    return body;
  }

  step(dt: number): void {
    if (!this.#alive) return;
    if (this.#isDispatching) {
      throw new Error("A contact listener can't call step(): the last step isn't done yet.");
    }
    if (!(Math.fround(finite(dt, 'dt')) > 0)) {
      throw new RangeError(`dt must be above 0 seconds, but is ${dt}.`);
    }

    const { box2d, world } = this.#bodies;
    const start = performance.now();
    this.#bodies.recycleSlots();
    const eventCount = box2d.api.step(world, dt, this.#subSteps);
    this.stats.stepMs = performance.now() - start;
    this.stats.bodies = this.#bodies.count;
    this.stats.awake = box2d.api.getAwakeCount(world);
    this.stats.contacts = box2d.api.getTouchingCount(world);

    this.#isDispatching = true;
    try {
      this.#dispatchContacts(eventCount);
    } finally {
      this.#isDispatching = false;
    }
  }

  raycast(
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    collidesWith?: readonly string[],
  ): RayHit<T> | null {
    if (!this.#alive) return null;
    const deltaX = Math.fround(finite(toX - finite(fromX, 'fromX'), 'toX - fromX'));
    const deltaY = Math.fround(finite(toY - finite(fromY, 'fromY'), 'toY - fromY'));
    if (deltaX === 0 && deltaY === 0) return null;

    const { box2d, world, categories } = this.#bodies;
    const { low, high } = categories.find(collidesWith, 'collidesWith');
    const address = box2d.api.castRay(world, fromX, fromY, deltaX, deltaY, low, high);
    if (address === 0) return null;

    const index = address / 4;
    const { floats, integers } = box2d;
    const body = this.#bodies.get(integers[index + rayHit.slot]!);
    return {
      other: body.owner,
      body,
      shape: integers[index + rayHit.shape]!,
      x: floats[index + rayHit.x]!,
      y: floats[index + rayHit.y]!,
      normal: { x: floats[index + rayHit.normalX]!, y: floats[index + rayHit.normalY]! },
      distance: floats[index + rayHit.fraction]! * Math.hypot(deltaX, deltaY),
    };
  }

  destroy(): void {
    if (!this.#alive) return;
    this.#alive = false;
    const { box2d, world } = this.#bodies;
    this.#bodies.detachAll();
    box2d.api.destroyWorld(world);
    Object.assign(this.stats, { bodies: 0, awake: 0, contacts: 0, stepMs: 0 });
  }

  #dispatchContacts(count: number): void {
    if (count === 0) return;
    const { box2d, world } = this.#bodies;
    // The events stay in place until the next step. The arrays that show them do not: a listener
    // can create bodies, which can grow the memory.
    const first = box2d.api.getContactEvents(world) / 4;
    let errors: unknown[] | null = null;

    // A listener can also destroy the world.
    for (let i = 0; i < count && this.#alive; i++) {
      const index = first + i * contactEvent.size;
      const { floats, integers } = box2d;
      const bodyA = this.#bodies.get(integers[index + contactEvent.slotA]!);
      const bodyB = this.#bodies.get(integers[index + contactEvent.slotB]!);
      const shapeA = integers[index + contactEvent.shapeA]!;
      const shapeB = integers[index + contactEvent.shapeB]!;
      const flags = integers[index + contactEvent.flags]!;
      const x = floats[index + contactEvent.normalX]!;
      const y = floats[index + contactEvent.normalY]!;
      const began = (flags & contactFlag.began) !== 0;
      const isTrigger = (flags & contactFlag.isSensor) !== 0;
      const listenersA = began ? bodyA.contactListeners : bodyA.contactEndListeners;
      const listenersB = began ? bodyB.contactListeners : bodyB.contactEndListeners;

      errors = notify(bodyA, listenersA, bodyB, shapeA, shapeB, x, y, isTrigger, errors);
      errors = notify(bodyB, listenersB, bodyA, shapeB, shapeA, 0 - x, 0 - y, isTrigger, errors);
    }

    if (errors !== null) {
      throw errors.length === 1
        ? errors[0]
        : new AggregateError(errors, `${errors.length} contact listeners threw an error.`);
    }
  }
}

/**
 * Calls the listeners of one body. An error in one of them must not hide a contact from the
 * others, so errors are kept for later.
 */
function notify<T>(
  body: PhysicsBody<T>,
  listeners: ContactListeners<T>,
  otherBody: PhysicsBody<T>,
  shape: number,
  otherShape: number,
  normalX: number,
  normalY: number,
  isTrigger: boolean,
  errors: unknown[] | null,
): unknown[] | null {
  const { entries } = listeners;
  if (entries.length === 0 || !body.alive) return errors;

  const other = otherBody.owner;
  const normal = { x: normalX, y: normalY };
  const contact: Contact<T> = { other, otherBody, shape, otherShape, normal, isTrigger };
  for (const entry of entries) {
    if (!body.alive) break;
    if (entry.removed) continue;
    try {
      entry.listener(other, contact);
    } catch (error) {
      errors ??= [];
      errors.push(error);
    }
  }
  return errors;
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
