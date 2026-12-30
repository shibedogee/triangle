import { bodyState, bodyType, teleportPart } from '@triangle/box2d';
import type { Rect, Vec2 } from '../math.ts';
import type { BodyStore } from './body-store.ts';
import { finite, notNegative } from './checks.ts';
import type { WorldJoint } from './joints.ts';
import { Listeners } from './listeners.ts';
import { BodyShape } from './shapes.ts';
import type {
  Body,
  BodyDef,
  BodyType,
  Contact,
  ContactListener,
  Hit,
  HitListener,
  Pose,
  ShapeDef,
} from './types.ts';

export class PhysicsBody<T> implements Body<T> {
  owner: T;
  readonly position: Vec2 = new Position<T>(this);
  readonly velocity: Vec2 = new Velocity<T>(this);
  readonly canSleep: boolean;
  readonly contactListeners = new Listeners<[other: T, contact: Contact<T>]>();
  readonly contactEndListeners = new Listeners<[other: T, contact: Contact<T>]>();
  readonly hitListeners = new Listeners<[other: T, hit: Hit<T>]>();
  /** How many pairs of shapes touch, by the other body. */
  readonly touched = new Map<PhysicsBody<T>, number>();
  readonly jointSet = new Set<WorldJoint<T>>();
  /** The world that the body is in. */
  store: BodyStore<T>;
  slot = -1;
  #shapes: readonly BodyShape<T>[] = [];
  #shapeCount = 0;
  #type: BodyType;
  #mass = 0;
  #gravityScale: number;
  #linearDamping: number;
  #angularDamping: number;
  #fixedRotation: boolean;
  #bullet: boolean;
  #enabled = true;
  #reportsHits = false;
  /** The numbers of `bodyState` when the body was destroyed. Null while it lives. */
  #lastState: Float32Array | null = null;

  /** Checks the definition. The store puts the body into the world after that. */
  constructor(store: BodyStore<T>, def: BodyDef, owner: T) {
    const type = checkType(def.type ?? 'dynamic');
    this.store = store;
    this.owner = owner;
    this.#type = type;
    this.#shapes = def.shapes.map((shape) => this.#makeShape(shape));
    if (type === 'dynamic' && this.#shapes.length === 0) {
      throw new Error('A dynamic body needs at least one shape: without it, it has no mass.');
    }
    this.#gravityScale = finite(def.gravityScale ?? 1, 'gravityScale');
    this.#linearDamping = notNegative(def.linearDamping ?? 0, 'linearDamping');
    this.#angularDamping = notNegative(def.angularDamping ?? 0, 'angularDamping');
    this.#fixedRotation = def.fixedRotation ?? false;
    this.#bullet = def.bullet ?? false;
    this.canSleep = def.canSleep ?? true;
  }

  get alive(): boolean {
    return this.#lastState === null;
  }

  get type(): BodyType {
    return this.#type;
  }

  set type(value: BodyType) {
    checkType(value);
    if (!this.alive || value === this.#type) return;
    const { box2d, world } = this.store;
    const previous = this.#type;
    box2d.api.setBodyType(world, this.slot, bodyType[value]);
    this.#type = value;
    try {
      this.#checkMass();
    } catch (error) {
      box2d.api.setBodyType(world, this.slot, bodyType[previous]);
      this.#type = previous;
      this.updateMass();
      throw error;
    }
  }

  get shapes(): readonly BodyShape<T>[] {
    return this.#shapes;
  }

  addShape(def: ShapeDef): BodyShape<T> {
    const shape = this.#makeShape(def);
    if (!this.alive) return shape;
    shape.check(this.store);
    shape.attach(this.store, this.slot);
    this.#shapes = [...this.#shapes, shape];
    this.updateMass();
    if (this.#reportsHits) this.store.box2d.api.enableHits(this.store.world, this.slot);
    this.awake = true;
    return shape;
  }

  removeShape(shape: BodyShape<T>): void {
    if (!this.alive || !this.#shapes.includes(shape)) return;
    this.awake = true;
    shape.detach(this.store);
    this.#shapes = this.#shapes.filter((other) => other !== shape);
    this.updateMass();
  }

  get joints(): readonly WorldJoint<T>[] {
    return [...this.jointSet];
  }

  /** The index into `shapes` of what events and queries report, or -1 if it is gone. */
  indexOfShape(number: number): number {
    const shapes = this.#shapes;
    return shapes[number]?.number === number
      ? number
      : shapes.findIndex((shape) => shape.number === number);
  }

  #makeShape(def: ShapeDef): BodyShape<T> {
    return new BodyShape(this, def, this.#shapeCount++);
  }

  get mass(): number {
    return this.#mass;
  }

  updateMass(): void {
    this.#mass = this.store.box2d.api.updateMass(this.store.world, this.slot);
  }

  #checkMass(): void {
    this.updateMass();
    if (this.#type === 'dynamic' && !(this.#mass > 0)) {
      throw new Error(
        'A dynamic body needs mass. Give it a box, circle, capsule or polygon with a density ' +
          'above 0. Chains have no mass.',
      );
    }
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
    finite(value, 'angularVelocity');
    this.#call((api, world, slot) => api.setAngularVelocity(world, slot, value));
  }

  get gravityScale(): number {
    return this.#gravityScale;
  }

  set gravityScale(value: number) {
    if (!this.alive) return;
    finite(value, 'gravityScale');
    this.#call((api, world, slot) => {
      api.setGravityScale(world, slot, value);
      this.#gravityScale = value;
    });
  }

  get linearDamping(): number {
    return this.#linearDamping;
  }

  set linearDamping(value: number) {
    if (!this.alive) return;
    notNegative(value, 'linearDamping');
    this.#call((api, world, slot) => {
      api.setDamping(world, slot, value, this.#angularDamping);
      this.#linearDamping = value;
    });
  }

  get angularDamping(): number {
    return this.#angularDamping;
  }

  set angularDamping(value: number) {
    if (!this.alive) return;
    notNegative(value, 'angularDamping');
    this.#call((api, world, slot) => {
      api.setDamping(world, slot, this.#linearDamping, value);
      this.#angularDamping = value;
    });
  }

  get fixedRotation(): boolean {
    return this.#fixedRotation;
  }

  set fixedRotation(value: boolean) {
    this.#call((api, world, slot) => {
      api.setFixedRotation(world, slot, value ? 1 : 0);
      this.#fixedRotation = value;
    });
  }

  get bullet(): boolean {
    return this.#bullet;
  }

  set bullet(value: boolean) {
    this.#call((api, world, slot) => {
      api.setBullet(world, slot, value ? 1 : 0);
      this.#bullet = value;
    });
  }

  get awake(): boolean {
    const { box2d, world } = this.store;
    return this.alive && this.#enabled && box2d.api.isAwake(world, this.slot) !== 0;
  }

  set awake(value: boolean) {
    if (!this.#enabled) return;
    this.#call((api, world, slot) => api.setAwake(world, slot, value ? 1 : 0));
  }

  get enabled(): boolean {
    return this.alive && this.#enabled;
  }

  set enabled(value: boolean) {
    if (value === this.#enabled) return;
    this.#call((api, world, slot) => {
      api.setEnabled(world, slot, value ? 1 : 0);
      this.#enabled = value;
    });
  }

  velocityAt(x: number, y: number): Vec2 {
    finite(x, 'x');
    finite(y, 'y');
    if (!this.alive) return { x: this.velocity.x, y: this.velocity.y };
    this.store.box2d.api.getVelocityAt(this.store.world, this.slot, x, y);
    return this.store.readPoint();
  }

  get centerOfMass(): Vec2 {
    if (!this.alive) return { x: this.position.x, y: this.position.y };
    this.store.box2d.api.getCenterOfMass(this.store.world, this.slot);
    return this.store.readPoint();
  }

  get bounds(): Rect {
    const { x, y } = this.position;
    if (!this.alive || this.#shapes.length === 0) return { x, y, width: 0, height: 0 };
    const { box2d, world } = this.store;
    box2d.api.getBounds(world, this.slot);
    const index = box2d.api.getOutput() / 4;
    const [left, top, right, bottom] = box2d.floats.subarray(index, index + 4);
    return { x: left!, y: top!, width: right! - left!, height: bottom! - top! };
  }

  applyForce(x: number, y: number): void {
    if (!this.alive) return;
    finite(x, 'force x');
    finite(y, 'force y');
    this.#call((api, world, slot) => api.applyForce(world, slot, x, y));
  }

  applyForceAt(x: number, y: number, pointX: number, pointY: number): void {
    if (!this.alive) return;
    finite(x, 'force x');
    finite(y, 'force y');
    finite(pointX, 'point x');
    finite(pointY, 'point y');
    this.#call((api, world, slot) => api.applyForceAt(world, slot, x, y, pointX, pointY));
  }

  applyImpulse(x: number, y: number): void {
    if (!this.alive) return;
    finite(x, 'impulse x');
    finite(y, 'impulse y');
    this.#call((api, world, slot) => api.applyImpulse(world, slot, x, y));
  }

  applyImpulseAt(x: number, y: number, pointX: number, pointY: number): void {
    if (!this.alive) return;
    finite(x, 'impulse x');
    finite(y, 'impulse y');
    finite(pointX, 'point x');
    finite(pointY, 'point y');
    this.#call((api, world, slot) => api.applyImpulseAt(world, slot, x, y, pointX, pointY));
  }

  applyTorque(torque: number): void {
    if (!this.alive) return;
    finite(torque, 'torque');
    this.#call((api, world, slot) => api.applyTorque(world, slot, torque));
  }

  applyAngularImpulse(impulse: number): void {
    if (!this.alive) return;
    finite(impulse, 'impulse');
    this.#call((api, world, slot) => api.applyAngularImpulse(world, slot, impulse));
  }

  applyBuoyancy(surfaceY: number, density: number, flowX = 0): void {
    if (!this.alive) return;
    finite(surfaceY, 'surfaceY');
    notNegative(density, 'density');
    finite(flowX, 'flowX');
    // Enough drag that a body comes to rest on the water after a few swings.
    this.#call((api, world, slot) => api.applyBuoyancy(world, slot, surfaceY, density, flowX, 2, 1));
  }

  applyWind(x: number, y: number, drag = 1, lift = 0): void {
    if (!this.alive) return;
    finite(x, 'wind x');
    finite(y, 'wind y');
    notNegative(drag, 'drag');
    notNegative(lift, 'lift');
    this.#call((api, world, slot) => api.applyWind(world, slot, x, y, drag, lift));
  }

  teleport(x: number, y: number, rotation?: number): void {
    if (!this.alive) return;
    finite(x, 'x');
    finite(y, 'y');
    if (rotation !== undefined) finite(rotation, 'rotation');
    const place = teleportPart.x | teleportPart.y;
    if (rotation === undefined) this.#teleport(place, x, y, 0);
    else this.#teleport(place | teleportPart.rotation, x, y, rotation);
  }

  moveTo(x: number, y: number, rotation = this.rotation): void {
    if (!this.alive) return;
    finite(x, 'x');
    finite(y, 'y');
    finite(rotation, 'rotation');
    const { stepSeconds } = this.store;
    this.#call((api, world, slot) => api.moveTo(world, slot, x, y, rotation, stepSeconds));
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

  get touching(): readonly T[] {
    const owners = new Set<T>();
    for (const body of this.touched.keys()) if (body.alive) owners.add(body.owner);
    return [...owners];
  }

  onContact(listener: ContactListener<T>): () => void {
    return this.contactListeners.add(listener);
  }

  onContactEnd(listener: ContactListener<T>): () => void {
    return this.contactEndListeners.add(listener);
  }

  onHit(listener: HitListener<T>): () => void {
    if (!this.#reportsHits) {
      this.#reportsHits = true;
      this.#call((api, world, slot) => api.enableHits(world, slot));
    }
    return this.hitListeners.add(listener);
  }

  destroy(): void {
    if (this.alive) this.store.remove(this);
  }

  /** Called by the store when Box2D is about to forget the body. */
  detach(): void {
    for (const joint of this.joints) joint.lose();
    const start = this.#stateIndex();
    this.#lastState = this.store.box2d.floats.slice(start, start + bodyState.size);
    this.touched.clear();
  }

  /** Called by the store for a body that was never in Box2D. */
  detachAt(x: number, y: number, rotation: number): void {
    this.#lastState = Float32Array.of(x, y, rotation, x, y, rotation, 0, 0, 0);
  }

  /** Called by the store when Box2D has the body and its shapes. */
  attach(store: BodyStore<T>, slot: number): void {
    const last = this.#lastState;
    const { box2d, world } = store;
    this.store = store;
    this.slot = slot;
    this.#lastState = null;
    try {
      this.#checkMass();
    } catch (error) {
      this.#lastState = last;
      throw error;
    }
    if (last !== null) {
      box2d.api.setVelocity(world, slot, last[bodyState.velocityX]!, last[bodyState.velocityY]!);
      box2d.api.setAngularVelocity(world, slot, last[bodyState.angularVelocity]!);
    }
    if (!this.#enabled) box2d.api.setEnabled(world, slot, 0);
    if (this.#reportsHits) box2d.api.enableHits(world, slot);
  }

  /** One of the numbers of `bodyState`. */
  read(field: number): number {
    return this.#lastState === null
      ? this.store.box2d.floats[this.#stateIndex() + field]!
      : this.#lastState[field]!;
  }

  /** Moves the body along the axis in `part`, and leaves the other one alone. */
  moveAlong(part: number, value: number, name: string): void {
    if (this.alive) this.#teleport(part, finite(value, name), value, 0);
  }

  setVelocity(x: number, y: number): void {
    this.#call((api, world, slot) => api.setVelocity(world, slot, x, y));
  }

  /** A destroyed body ignores every call. */
  #call(run: (api: BodyStore<T>['box2d']['api'], world: number, slot: number) => void): void {
    if (this.alive) run(this.store.box2d.api, this.store.world, this.slot);
  }

  #stateIndex(): number {
    return this.store.statesIndex + this.slot * bodyState.size;
  }

  #teleport(parts: number, x: number, y: number, rotation: number): void {
    this.store.box2d.api.teleport(this.store.world, this.slot, parts, x, y, rotation);
  }
}

function checkType(type: BodyType): BodyType {
  if (!Object.hasOwn(bodyType, type)) {
    throw new Error(`type must be static, kinematic or dynamic, but is "${type}".`);
  }
  return type;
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
    this.#body.moveAlong(teleportPart.x, value, 'position.x');
  }

  get y(): number {
    return this.#body.read(bodyState.y);
  }

  set y(value: number) {
    this.#body.moveAlong(teleportPart.y, value, 'position.y');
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
