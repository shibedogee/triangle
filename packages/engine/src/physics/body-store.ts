import { bodyFlag, bodyType, type Box2D } from '@triangle/box2d';
import type { Vec2 } from '../math.ts';
import { PhysicsBody } from './body.ts';
import { Categories } from './categories.ts';
import { finite } from './checks.ts';
import type { BodyDef, Pose } from './types.ts';

/** The bodies of one world, by the slot numbers that Box2D reports them with. */
export class BodyStore<T> {
  readonly box2d: Box2D;
  /** The world's address, for the functions of `box2d.api`. */
  readonly world: number;
  readonly categories = new Categories();
  /** Where the states of the bodies start in `box2d.floats`. */
  statesIndex = 0;
  /** Living bodies. */
  count = 0;
  /** False once the world is gone. */
  alive = true;
  /** The length of a step in seconds. */
  stepSeconds = 1 / 60;

  readonly #bodies: (PhysicsBody<T> | undefined)[] = [];
  readonly #freeSlots: number[] = [];
  // The step after a body's end still reports its last contacts, so its slot stays taken until
  // the step after that one.
  #destroyed: number[] = [];
  #destroyedEarlier: number[] = [];

  constructor(box2d: Box2D, world: number) {
    this.box2d = box2d;
    this.world = world;
  }

  /** Also finds bodies that were destroyed, or went to another world, since the last step began. */
  get(slot: number): PhysicsBody<T> {
    return this.#bodies[slot]!;
  }

  *[Symbol.iterator](): Iterator<PhysicsBody<T>> {
    for (const [slot, body] of this.#bodies.entries()) {
      if (body !== undefined && this.isHere(body, slot)) yield body;
    }
  }

  /** Whether the body that was found at a slot still is there. */
  isHere(body: PhysicsBody<T>, slot: number): boolean {
    return body.alive && body.store === this && body.slot === slot;
  }

  /** The two numbers that some functions of Box2D leave. */
  readPoint(): Vec2 {
    const index = this.box2d.api.getOutput() / 4;
    const { floats } = this.box2d;
    return { x: floats[index]!, y: floats[index + 1]! };
  }

  create(def: BodyDef, owner: T, { x = 0, y = 0, rotation = 0 }: Partial<Pose>): PhysicsBody<T> {
    const body = new PhysicsBody(this, def, owner);
    finite(x, 'x');
    finite(y, 'y');
    finite(rotation, 'rotation');
    if (this.alive) this.add(body, { x, y, rotation });
    else body.detachAt(x, y, rotation);
    return body;
  }

  /** Puts a body that is in no world into this one. */
  add(body: PhysicsBody<T>, { x, y, rotation }: Pose): void {
    const { box2d, world } = this;
    for (const shape of body.shapes) shape.check(this);

    // Everything that can be checked is checked. Only now start to change the world.
    const slot = this.#freeSlots.pop() ?? this.#bodies.length;
    this.#bodies[slot] = undefined;
    box2d.api.createBody(
      world,
      slot,
      bodyType[body.type],
      x,
      y,
      rotation,
      (body.fixedRotation ? bodyFlag.fixedRotation : 0) |
        (body.bullet ? bodyFlag.bullet : 0) |
        (body.canSleep ? bodyFlag.canSleep : 0),
      body.gravityScale,
      body.linearDamping,
      body.angularDamping,
    );
    this.statesIndex = box2d.api.getBodyStates(world) / 4;

    try {
      for (const shape of body.shapes) shape.attach(this, slot);
      body.attach(this, slot);
      this.#bodies[slot] = body;
      this.count += 1;
    } catch (error) {
      for (const shape of body.shapes) shape.detach(this);
      box2d.api.destroyBody(world, slot);
      this.#destroyed.push(slot);
      throw error;
    }
  }

  /** Takes a body out of this world. */
  remove(body: PhysicsBody<T>): void {
    body.detach();
    this.box2d.api.destroyBody(this.world, body.slot);
    for (const shape of body.shapes) shape.detach(this);
    this.#destroyed.push(body.slot);
    this.count -= 1;
  }

  /** Call this before each step. */
  recycleSlots(): void {
    const recycled = this.#destroyedEarlier;
    for (const slot of recycled) {
      this.#bodies[slot] = undefined;
      this.#freeSlots.push(slot);
    }
    recycled.length = 0;
    this.#destroyedEarlier = this.#destroyed;
    this.#destroyed = recycled;
  }

  /** Call this before the world goes. */
  detachAll(): void {
    for (const body of this) body.detach();
    this.#bodies.length = 0;
    this.count = 0;
    this.alive = false;
  }
}
