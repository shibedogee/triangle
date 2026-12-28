import { bodyFlag, bodyType, type Box2D } from '@triangle/box2d';
import { PhysicsBody } from './body.ts';
import { Categories } from './categories.ts';
import { finite, notNegative } from './checks.ts';
import { prepareShape } from './shapes.ts';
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

  /** Also finds bodies that were destroyed since the last step began. */
  get(slot: number): PhysicsBody<T> {
    return this.#bodies[slot]!;
  }

  create(def: BodyDef, owner: T, pose: Partial<Pose>): PhysicsBody<T> {
    const { box2d, world } = this;
    const { type = 'dynamic', gravityScale = 1 } = def;
    if (!Object.hasOwn(bodyType, type)) {
      throw new Error(`type must be static, kinematic or dynamic, but is "${type}".`);
    }

    const shapes = def.shapes.map((shape, i) => prepareShape(shape, i, this.categories));
    if (type === 'dynamic' && shapes.length === 0) {
      throw new Error('A dynamic body needs at least one shape: without it, it has no mass.');
    }

    const flags =
      (def.fixedRotation ? bodyFlag.fixedRotation : 0) |
      (def.bullet ? bodyFlag.bullet : 0) |
      ((def.canSleep ?? true) ? bodyFlag.canSleep : 0);
    const x = finite(pose.x ?? 0, 'x');
    const y = finite(pose.y ?? 0, 'y');
    const rotation = finite(pose.rotation ?? 0, 'rotation');
    finite(gravityScale, 'gravityScale');
    const linearDamping = notNegative(def.linearDamping ?? 0, 'linearDamping');
    const angularDamping = notNegative(def.angularDamping ?? 0, 'angularDamping');

    // Everything that can be checked is checked. Only now start to change the world.
    const slot = this.#freeSlots.pop() ?? this.#bodies.length;
    this.#bodies[slot] = undefined;
    box2d.api.createBody(
      world,
      slot,
      bodyType[type],
      x,
      y,
      rotation,
      flags,
      gravityScale,
      linearDamping,
      angularDamping,
    );
    this.statesIndex = box2d.api.getBodyStates(world) / 4;

    try {
      shapes.forEach((shape, index) => {
        box2d.api.defineShape(
          shape.density,
          shape.friction,
          shape.bounce,
          shape.isSensor ? 1 : 0,
          shape.category.low,
          shape.category.high,
          shape.mask.low,
          shape.mask.high,
        );
        if (shape.add(box2d, world, slot, index) === 0) throw new Error(shape.refusal);
      });
      const mass = box2d.api.updateMass(world, slot);
      if (type === 'dynamic' && !(mass > 0)) {
        throw new Error(
          'A dynamic body needs mass. Give it a box, circle, capsule or polygon with a density ' +
            'above 0. Chains have no mass.',
        );
      }
      const body = new PhysicsBody(this, slot, owner, type, mass, gravityScale);
      this.#bodies[slot] = body;
      this.count += 1;
      return body;
    } catch (error) {
      box2d.api.destroyBody(world, slot);
      this.#destroyed.push(slot);
      throw error;
    }
  }

  /** A body that is destroyed from the start, for a world that is gone. */
  createDetached(def: BodyDef, owner: T, pose: Partial<Pose>): PhysicsBody<T> {
    const body = new PhysicsBody(this, -1, owner, def.type ?? 'dynamic', 0, def.gravityScale ?? 1);
    body.detachAt(pose.x ?? 0, pose.y ?? 0, pose.rotation ?? 0);
    return body;
  }

  destroy(body: PhysicsBody<T>): void {
    body.detach();
    this.box2d.api.destroyBody(this.world, body.slot);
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
    for (const body of this.#bodies) {
      if (body?.alive) body.detach();
    }
    this.#bodies.length = 0;
    this.count = 0;
  }
}
