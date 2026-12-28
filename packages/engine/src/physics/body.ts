import { bodyState, teleportPart } from '@triangle/box2d';
import type { Vec2 } from '../math.ts';
import type { BodyStore } from './body-store.ts';
import { finite } from './checks.ts';
import { ContactListeners } from './listeners.ts';
import type { Body, BodyType, ContactListener, Pose } from './types.ts';

export class PhysicsBody<T> implements Body<T> {
  readonly owner: T;
  readonly type: BodyType;
  readonly mass: number;
  readonly position: Vec2 = new Position<T>(this);
  readonly velocity: Vec2 = new Velocity<T>(this);
  readonly contactListeners = new ContactListeners<T>();
  readonly contactEndListeners = new ContactListeners<T>();
  readonly slot: number;
  readonly #store: BodyStore<T>;
  #gravityScale: number;
  /** The numbers of `bodyState` when the body was destroyed. Null while it lives. */
  #lastState: Float32Array | null = null;

  constructor(
    store: BodyStore<T>,
    slot: number,
    owner: T,
    type: BodyType,
    mass: number,
    gravityScale: number,
  ) {
    this.#store = store;
    this.slot = slot;
    this.owner = owner;
    this.type = type;
    this.mass = mass;
    this.#gravityScale = gravityScale;
  }

  get alive(): boolean {
    return this.#lastState === null;
  }

  get rotation(): number {
    return this.read(bodyState.rotation);
  }

  set rotation(value: number) {
    if (this.alive) this.#teleport(teleportPart.rotation, 0, 0, finite(value, 'rotation'));
  }

  get angularVelocity(): number {
    return this.read(bodyState.angularVelocity);
  }

  set angularVelocity(value: number) {
    if (!this.alive) return;
    const { box2d, world } = this.#store;
    box2d.api.setAngularVelocity(world, this.slot, finite(value, 'angularVelocity'));
  }

  get gravityScale(): number {
    return this.#gravityScale;
  }

  set gravityScale(value: number) {
    if (!this.alive) return;
    const { box2d, world } = this.#store;
    box2d.api.setGravityScale(world, this.slot, finite(value, 'gravityScale'));
    this.#gravityScale = value;
  }

  get awake(): boolean {
    const { box2d, world } = this.#store;
    return this.alive && box2d.api.isAwake(world, this.slot) !== 0;
  }

  set awake(value: boolean) {
    if (!this.alive) return;
    const { box2d, world } = this.#store;
    box2d.api.setAwake(world, this.slot, value ? 1 : 0);
  }

  applyForce(x: number, y: number): void {
    if (!this.alive) return;
    const { box2d, world } = this.#store;
    box2d.api.applyForce(world, this.slot, finite(x, 'force x'), finite(y, 'force y'));
  }

  applyImpulse(x: number, y: number): void {
    if (!this.alive) return;
    const { box2d, world } = this.#store;
    box2d.api.applyImpulse(world, this.slot, finite(x, 'impulse x'), finite(y, 'impulse y'));
  }

  applyTorque(torque: number): void {
    if (!this.alive) return;
    const { box2d, world } = this.#store;
    box2d.api.applyTorque(world, this.slot, finite(torque, 'torque'));
  }

  teleport(x: number, y: number, rotation?: number): void {
    if (!this.alive) return;
    finite(x, 'x');
    finite(y, 'y');
    if (rotation === undefined) {
      this.#teleport(teleportPart.x | teleportPart.y, x, y, 0);
    } else {
      const all = teleportPart.x | teleportPart.y | teleportPart.rotation;
      this.#teleport(all, x, y, finite(rotation, 'rotation'));
    }
  }

  interpolate(alpha: number, out: Pose): void {
    const x = this.read(bodyState.previousX);
    const y = this.read(bodyState.previousY);
    const rotation = this.read(bodyState.previousRotation);
    out.x = x + (this.read(bodyState.x) - x) * alpha;
    out.y = y + (this.read(bodyState.y) - y) * alpha;
    // Rotations are between -π and π. The short way round can cross from one end to the other.
    out.rotation = wrap(rotation + wrap(this.read(bodyState.rotation) - rotation) * alpha);
  }

  onContact(listener: ContactListener<T>): () => void {
    return this.contactListeners.add(listener);
  }

  onContactEnd(listener: ContactListener<T>): () => void {
    return this.contactEndListeners.add(listener);
  }

  destroy(): void {
    if (this.alive) this.#store.destroy(this);
  }

  /** Called by the store when Box2D is about to forget the body. */
  detach(): void {
    const start = this.#stateIndex();
    this.#lastState = this.#store.box2d.floats.slice(start, start + bodyState.size);
  }

  /** Called by the store for a body that was never in Box2D. */
  detachAt(x: number, y: number, rotation: number): void {
    this.#lastState = Float32Array.of(x, y, rotation, x, y, rotation, 0, 0, 0);
  }

  /** One of the numbers of `bodyState`. */
  read(field: number): number {
    return this.#lastState === null
      ? this.#store.box2d.floats[this.#stateIndex() + field]!
      : this.#lastState[field]!;
  }

  /** Moves the body along the axis in `part`, and leaves the other one alone. */
  moveAlong(part: number, value: number): void {
    this.#teleport(part, value, value, 0);
  }

  setVelocity(x: number, y: number): void {
    this.#store.box2d.api.setVelocity(this.#store.world, this.slot, x, y);
  }

  #teleport(parts: number, x: number, y: number, rotation: number): void {
    this.#store.box2d.api.teleport(this.#store.world, this.slot, parts, x, y, rotation);
  }

  #stateIndex(): number {
    return this.#store.statesIndex + this.slot * bodyState.size;
  }
}

function wrap(angle: number): number {
  if (angle > Math.PI) return angle - 2 * Math.PI;
  if (angle < -Math.PI) return angle + 2 * Math.PI;
  return angle;
}

class Position<T> implements Vec2 {
  readonly #body: PhysicsBody<T>;

  constructor(body: PhysicsBody<T>) {
    this.#body = body;
  }

  get x(): number {
    return this.#body.read(bodyState.x);
  }

  set x(value: number) {
    if (this.#body.alive) this.#body.moveAlong(teleportPart.x, finite(value, 'position.x'));
  }

  get y(): number {
    return this.#body.read(bodyState.y);
  }

  set y(value: number) {
    if (this.#body.alive) this.#body.moveAlong(teleportPart.y, finite(value, 'position.y'));
  }
}

class Velocity<T> implements Vec2 {
  readonly #body: PhysicsBody<T>;

  constructor(body: PhysicsBody<T>) {
    this.#body = body;
  }

  get x(): number {
    return this.#body.read(bodyState.velocityX);
  }

  set x(value: number) {
    if (this.#body.alive) this.#body.setVelocity(finite(value, 'velocity.x'), this.y);
  }

  get y(): number {
    return this.#body.read(bodyState.velocityY);
  }

  set y(value: number) {
    if (this.#body.alive) this.#body.setVelocity(this.x, finite(value, 'velocity.y'));
  }
}
