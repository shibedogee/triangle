import { jointKind, jointSetting } from '@triangle/box2d';
import { type Point, toVec2, type Vec2 } from '../math.ts';
import type { BodyStore } from './body-store.ts';
import type { PhysicsBody } from './body.ts';
import { finite, notNegative } from './checks.ts';
import { Listeners } from './listeners.ts';
import type { Joint, JointDef, Limits, Spring } from './types.ts';

type Kind = JointDef<unknown>['kind'];
type Settings = Partial<Record<Exclude<keyof typeof jointSetting, 'size'>, number>>;

/** Box2D can't tell larger angles from smaller ones: half a turn is as far as they go. */
const LARGEST_ANGLE = 3.1;
const integerSettings: ReadonlySet<string> = new Set(['collide', 'hasLimits', 'hasMotor']);

/** The joints of one world, by the slot numbers that Box2D reports them with. */
export class JointStore<T> {
  readonly #bodies: BodyStore<T>;
  readonly #joints: (WorldJoint<T> | undefined)[] = [];
  readonly #freeSlots: number[] = [];

  constructor(bodies: BodyStore<T>) {
    this.#bodies = bodies;
  }

  create(def: JointDef<PhysicsBody<T>>): WorldJoint<T> {
    const a = this.#check(def.a, 'a');
    const b = def.b === null || def.b === undefined ? null : this.#check(def.b, 'b');
    if (a === b) throw new Error('a and b are the same body. Use null for b to tie a to the world.');
    const settings = settingsOf(def, a, b);

    const { box2d, world } = this.#bodies;
    const start = box2d.api.getJointSettings() / 4;
    for (const [name, index] of Object.entries(jointSetting)) {
      if (name === 'size') continue;
      const value = settings[name as keyof Settings] ?? 0;
      if (integerSettings.has(name)) box2d.integers[start + index] = value;
      else box2d.floats[start + index] = value;
    }
    const slot = this.#freeSlots.pop() ?? this.#joints.length;
    // The world is body A for Box2D, so that a motor turns `a` the way one expects.
    const slotA = b === null ? -1 : a.slot;
    const slotB = b === null ? a.slot : b.slot;
    box2d.api.createJoint(world, slot, jointKind[def.kind], slotA, slotB);

    const bodies = b === null ? [a] : [a, b];
    const joint = new WorldJoint(this.#bodies, def, bodies, endsOf(settings, b !== null), slot, (isGone) => {
      if (!isGone) box2d.api.destroyJoint(world, slot);
      for (const body of bodies) body.jointSet.delete(joint);
      this.#joints[slot] = undefined;
      this.#freeSlots.push(slot);
    });
    this.#joints[slot] = joint;
    for (const body of bodies) body.jointSet.add(joint);
    return joint;
  }

  #check(body: PhysicsBody<T>, name: string): PhysicsBody<T> {
    if (!body?.alive || body.store !== this.#bodies) {
      throw new Error(`${name} must be a body that is in this physics world.`);
    }
    return body;
  }

  /** Takes away the joints that had to hold too much in the last step, and tells their listeners. */
  breakStrained(errors: unknown[]): void {
    const { box2d, world } = this.#bodies;
    const count = box2d.api.getStrainedCount(world);
    if (count === 0) return;
    const start = box2d.api.getStrainedJoints(world) / 4;
    const strained = Array.from(box2d.integers.subarray(start, start + count), (slot) => this.#joints[slot]);
    for (const joint of strained) {
      if (!joint?.alive) continue;
      joint.destroy();
      joint.breakListeners.call({ alive: true }, errors);
    }
  }
}

export class WorldJoint<T> implements Joint<T> {
  readonly kind: Kind;
  readonly breakListeners = new Listeners<[]>();
  readonly #a: PhysicsBody<T>;
  readonly #b: PhysicsBody<T> | null;
  readonly #store: BodyStore<T>;
  readonly #slot: number;
  /** Relative to `a` and `b`, or to the world without `b`. */
  readonly #ends: [Vec2, Vec2];
  readonly #end: (isGone: boolean) => void;
  #motorSpeed: number | null;
  #limits: Limits | null;
  #length: number;
  #alive = true;
  #lastValue = 0;

  constructor(
    store: BodyStore<T>,
    def: JointDef<PhysicsBody<T>>,
    [a, b = null]: readonly (PhysicsBody<T> | null)[],
    ends: [Vec2, Vec2],
    slot: number,
    end: (isGone: boolean) => void,
  ) {
    this.kind = def.kind;
    this.#store = store;
    this.#a = a!;
    this.#b = b;
    this.#ends = ends;
    this.#slot = slot;
    this.#end = end;
    this.#motorSpeed = ('motor' in def ? def.motor?.speed : undefined) ?? null;
    this.#limits = ('limits' in def ? def.limits : undefined) ?? null;
    this.#length = def.kind === 'distance' ? (def.length ?? this.value) : 0;
  }

  get a(): T {
    return this.#a.owner;
  }

  get b(): T | null {
    return this.#b?.owner ?? null;
  }

  get alive(): boolean {
    return this.#alive;
  }

  get value(): number {
    const { box2d, world } = this.#store;
    return this.#alive ? box2d.api.getJointValue(world, this.#slot) : this.#lastValue;
  }

  get force(): number {
    const { box2d, world } = this.#store;
    return this.#alive ? box2d.api.getJointForce(world, this.#slot) : 0;
  }

  get ends(): readonly [Vec2, Vec2] {
    const [a, b] = this.#ends;
    return [toWorld(this.#a, a), toWorld(this.#b, b)];
  }

  get motorSpeed(): number {
    return this.#motorSpeed ?? 0;
  }

  set motorSpeed(value: number) {
    if (this.#motorSpeed === null) {
      throw new Error(`This ${this.kind} joint has no motor. Give it one when you join the bodies.`);
    }
    this.#motorSpeed = finite(value, 'motorSpeed');
    const { box2d, world } = this.#store;
    if (this.#alive) box2d.api.setMotorSpeed(world, this.#slot, value);
  }

  get limits(): Limits | null {
    return this.#limits;
  }

  set limits(value: Limits | null) {
    if (this.kind === 'weld' || this.kind === 'mouse') {
      throw new Error(`A ${this.kind} joint can't have limits.`);
    }
    if (value !== null) checkLimits(value, this.kind);
    this.#limits = value;
    const { box2d, world } = this.#store;
    const [min, max] = value ?? [0, 0];
    if (this.#alive) box2d.api.setLimits(world, this.#slot, value === null ? 0 : 1, min, max);
  }

  get length(): number {
    return this.#length;
  }

  set length(value: number) {
    if (this.kind !== 'distance') throw new Error(`A ${this.kind} joint has no length.`);
    this.#length = notNegative(value, 'length');
    const { box2d, world } = this.#store;
    if (this.#alive) box2d.api.setRestLength(world, this.#slot, value);
  }

  setTarget(x: number, y: number): void {
    if (this.kind !== 'mouse') throw new Error(`A ${this.kind} joint has no target.`);
    finite(x, 'target x');
    finite(y, 'target y');
    const { box2d, world } = this.#store;
    if (!this.#alive) return;
    this.#ends[1] = { x, y };
    box2d.api.setTarget(world, this.#slot, x, y);
  }

  onBreak(listener: () => void): () => void {
    return this.breakListeners.add(listener);
  }

  destroy(): void {
    this.#finish(false);
  }

  /** Called when one of its bodies goes, which takes the joint out of Box2D. */
  lose(): void {
    this.#finish(true);
  }

  #finish(isGone: boolean): void {
    if (!this.#alive) return;
    this.#lastValue = this.value;
    this.#alive = false;
    this.#end(isGone);
  }
}

function settingsOf<T>(
  def: JointDef<PhysicsBody<T>>,
  a: PhysicsBody<T>,
  b: PhysicsBody<T> | null,
): Settings {
  if (!Object.hasOwn(jointKind, def.kind)) {
    throw new Error(`kind must be ${Object.keys(jointKind).join(', ')}, but is "${String(def.kind)}".`);
  }
  const anchorA = pointOf(def.anchorA ?? [0, 0], 'anchorA');
  const place = toWorld(a, anchorA);
  if (def.kind === 'distance' && b === null && def.anchorB === undefined) {
    throw new Error('A distance joint without b needs anchorB: the place in the world that it holds on to.');
  }
  const defaultB = def.kind === 'distance' ? { x: 0, y: 0 } : toLocal(b, place);
  const anchorB = def.anchorB === undefined ? defaultB : pointOf(def.anchorB, 'anchorB');

  // The direction of the joint's line is given as `a` sees it. Both bodies start at 0.
  const axis = 'axis' in def ? def.axis : def.kind === 'wheel' ? ([0, -1] as const) : undefined;
  const direction = axis === undefined ? 0 : angleOf(axis);
  const worldDirection = a.rotation + direction;

  const inA = { x: anchorA.x, y: anchorA.y, angle: direction };
  const inB = { x: anchorB.x, y: anchorB.y, angle: worldDirection - (b?.rotation ?? 0) };
  const [first, second] = b === null ? [inB, inA] : [inA, inB];
  const settings: Settings = {
    anchorAX: first.x,
    anchorAY: first.y,
    angleA: first.angle,
    anchorBX: second.x,
    anchorBY: second.y,
    angleB: second.angle,
    collide: def.collide ? 1 : 0,
    breakForce: notNegative(def.breakForce ?? 0, 'breakForce'),
    ...springOf(def.spring),
  };

  if (def.kind === 'mouse') {
    if (b !== null) throw new Error('A mouse joint pulls a to a place in the world: b must be null.');
    if (a.type !== 'dynamic') throw new Error('A mouse joint can only pull a dynamic body.');
    const target = pointOf(def.target, 'target');
    settings.anchorAX = target.x;
    settings.anchorAY = target.y;
    settings.angleA = 0;
    settings.angleB = 0;
    if (def.spring === undefined) Object.assign(settings, { hertz: 7.5, damping: 1 });
    settings.maxMotor = notNegative(def.maxForce ?? 100 * a.mass * 9.81, 'maxForce');
    return settings;
  }

  if ('limits' in def && def.limits !== undefined) {
    checkLimits(def.limits, def.kind);
    Object.assign(settings, { hasLimits: 1, lower: def.limits[0], upper: def.limits[1] });
  }
  if ('motor' in def && def.motor !== undefined) {
    const { motor } = def;
    const strongest = 'maxForce' in motor ? motor.maxForce : motor.maxTorque;
    settings.hasMotor = 1;
    settings.motorSpeed = finite(motor.speed, 'motor.speed');
    settings.maxMotor = notNegative(strongest, 'maxForce' in motor ? 'motor.maxForce' : 'motor.maxTorque');
  }
  if (def.kind === 'distance') {
    const end = toWorld(b, anchorB);
    settings.length = notNegative(def.length ?? Math.hypot(end.x - place.x, end.y - place.y), 'length');
  }
  return settings;
}

/** The places that the joint holds, that of `a` first. Without `b`, Box2D has them the other way round. */
function endsOf(settings: Settings, hasB: boolean): [Vec2, Vec2] {
  const one = { x: settings.anchorAX!, y: settings.anchorAY! };
  const other = { x: settings.anchorBX!, y: settings.anchorBY! };
  return hasB ? [one, other] : [other, one];
}

function checkLimits(limits: Limits, kind: Kind): void {
  const [min, max] = limits;
  finite(min, 'limits[0]');
  finite(max, 'limits[1]');
  if (min > max) throw new RangeError(`limits must go from the smaller to the larger, but are ${min} and ${max}.`);
  if (kind === 'revolute' && (min < -LARGEST_ANGLE || max > LARGEST_ANGLE)) {
    throw new RangeError(
      `The limits of a revolute joint must be between -${LARGEST_ANGLE} and ${LARGEST_ANGLE} radians, ` +
        `but are ${min} and ${max}.`,
    );
  }
  if (kind === 'distance' && min < 0) throw new RangeError(`limits[0] must be 0 or more, but is ${min}.`);
}

function springOf(spring: Spring | undefined): Settings {
  if (spring === undefined) return {};
  return {
    hertz: notNegative(spring.hertz, 'spring.hertz'),
    damping: notNegative(spring.damping ?? 0.5, 'spring.damping'),
  };
}

function angleOf(axis: Point): number {
  const { x, y } = pointOf(axis, 'axis');
  if (x === 0 && y === 0) throw new RangeError('axis must have a direction, but is [0, 0].');
  return Math.atan2(y, x);
}

function pointOf(point: Point, name: string): Vec2 {
  const { x, y } = toVec2(point);
  return { x: finite(x, `${name}.x`), y: finite(y, `${name}.y`) };
}

/** Null is the world. */
function toWorld<T>(body: PhysicsBody<T> | null, { x, y }: Vec2): Vec2 {
  if (body === null) return { x, y };
  const cos = Math.cos(body.rotation);
  const sin = Math.sin(body.rotation);
  return { x: body.position.x + x * cos - y * sin, y: body.position.y + x * sin + y * cos };
}

function toLocal<T>(body: PhysicsBody<T> | null, point: Vec2): Vec2 {
  if (body === null) return point;
  const cos = Math.cos(body.rotation);
  const sin = Math.sin(body.rotation);
  const x = point.x - body.position.x;
  const y = point.y - body.position.y;
  return { x: x * cos + y * sin, y: y * cos - x * sin };
}
