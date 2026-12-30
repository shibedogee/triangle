import type { Rect, Vec2 } from '../../src/math.ts';
import type {
  Body,
  BodyDef,
  BodyType,
  ContactListener,
  Hit,
  HitListener,
  Joint,
  Mover,
  PhysicsStats,
  PhysicsWorld,
  PhysicsWorldOptions,
  Pose,
  RayHit,
  Shape,
} from '../../src/physics/types.ts';

/** Bodies with gravity, velocities and 32-bit places. They touch only when a test says so. */
export class FakeWorld<T> implements PhysicsWorld<T> {
  readonly stats: PhysicsStats = { bodies: 0, awake: 0, contacts: 0, stepMs: 0 };
  readonly gravity: { x: number; y: number };
  readonly options: PhysicsWorldOptions;
  readonly bodies: FakeBody<T>[] = [];
  readonly #events: (() => void)[] = [];
  /** Called at the start of each step. */
  onStep: (() => void) | null = null;
  steps = 0;
  destroyed = false;
  paused = false;
  hitSpeed = 1;

  constructor(options: PhysicsWorldOptions = {}) {
    this.options = options;
    const [x, y] = options.gravity ?? [0, 9.81];
    this.gravity = { x, y };
  }

  createBody(def: BodyDef, owner: T, pose: Partial<Pose> = {}): FakeBody<T> {
    if (def.shapes.some((shape) => shape.category === 'refused')) throw new Error('No room left.');
    const body = new FakeBody(this, def, owner, pose);
    this.bodies.push(body);
    this.stats.bodies = this.bodies.length;
    return body;
  }

  remove(body: FakeBody<T>): void {
    this.bodies.splice(this.bodies.indexOf(body), 1);
    this.stats.bodies = this.bodies.length;
  }

  adopt(body: Body<T>): void {
    const moved = body as FakeBody<T>;
    moved.world.remove(moved);
    moved.world = this;
    this.bodies.push(moved);
    this.stats.bodies = this.bodies.length;
  }

  createMover(): Mover<T> {
    throw new Error('Not in this fake');
  }

  join(): Joint<T> {
    throw new Error('Not in this fake');
  }

  explode(): void {}
  draw(): void {}

  /** The two bodies hit each other in the next step. */
  hit(one: Body<T>, other: Body<T>): void {
    this.#events.push(() => {
      (one as FakeBody<T>).notify('hit', other as FakeBody<T>);
      (other as FakeBody<T>).notify('hit', one as FakeBody<T>);
    });
  }

  /** The two bodies start touching in the next step. */
  touch(one: Body<T>, other: Body<T>): void {
    this.#events.push(() => {
      (one as FakeBody<T>).notify('begin', other as FakeBody<T>);
      (other as FakeBody<T>).notify('begin', one as FakeBody<T>);
    });
  }

  separate(one: Body<T>, other: Body<T>): void {
    this.#events.push(() => {
      (one as FakeBody<T>).notify('end', other as FakeBody<T>);
      (other as FakeBody<T>).notify('end', one as FakeBody<T>);
    });
  }

  step(dt: number): void {
    if (this.destroyed) throw new Error('This world has been destroyed');
    this.steps += 1;
    this.onStep?.();
    for (const body of this.bodies) body.move(dt);
    this.stats.stepMs = 2;
    // Without a try, so a listener that throws takes the rest of the step down.
    for (const event of this.#events.splice(0)) event();
  }

  raycast(): RayHit<T> | null {
    return null;
  }

  raycastAll(): RayHit<T>[] {
    return [];
  }

  castShape(): RayHit<T> | null {
    return null;
  }

  nodesAt(): T[] {
    return [];
  }

  nodesInCircle(): T[] {
    return [];
  }

  nodesInBox(): T[] {
    return [];
  }

  destroy(): void {
    this.destroyed = true;
  }
}

type Event = 'begin' | 'end' | 'hit';

export class FakeBody<T> implements Body<T> {
  readonly owner: T;
  readonly def: BodyDef;
  type: BodyType;
  readonly position: { x: number; y: number };
  readonly velocity = { x: 0, y: 0 };
  readonly mass = 1;
  world: FakeWorld<T>;
  readonly #listeners: { event: Event; listener: HitListener<T> }[] = [];
  readonly #pose: Pose;
  readonly #previous: Pose;
  alive = true;
  angularVelocity = 0;
  gravityScale: number;
  awake = true;
  enabled = true;
  bullet = false;
  fixedRotation = false;
  linearDamping = 0;
  angularDamping = 0;
  readonly shapes: readonly Shape<T>[] = [];
  readonly joints: readonly Joint<T>[] = [];
  readonly touching: readonly T[] = [];
  teleports = 0;

  constructor(world: FakeWorld<T>, def: BodyDef, owner: T, pose: Partial<Pose>) {
    this.world = world;
    this.def = def;
    this.owner = owner;
    this.type = def.type ?? 'dynamic';
    this.gravityScale = def.gravityScale ?? 1;
    const { x = 0, y = 0, rotation = 0 } = pose;
    const now = { x: Math.fround(x), y: Math.fround(y), rotation: Math.fround(rotation) };
    this.#pose = now;
    this.#previous = { ...now };
    const teleport = (nextX: number, nextY: number): void => this.teleport(nextX, nextY);
    this.position = {
      get x() {
        return now.x;
      },
      set x(value) {
        teleport(value, now.y);
      },
      get y() {
        return now.y;
      },
      set y(value) {
        teleport(now.x, value);
      },
    };
  }

  get rotation(): number {
    return this.#pose.rotation;
  }

  set rotation(value: number) {
    this.teleport(this.#pose.x, this.#pose.y, value);
  }

  move(dt: number): void {
    Object.assign(this.#previous, this.#pose);
    if (this.type === 'static' || !this.enabled) return;
    if (this.type === 'dynamic') {
      this.velocity.x += this.world.gravity.x * this.gravityScale * dt;
      this.velocity.y += this.world.gravity.y * this.gravityScale * dt;
    }
    this.#pose.x = Math.fround(this.#pose.x + this.velocity.x * dt);
    this.#pose.y = Math.fround(this.#pose.y + this.velocity.y * dt);
    this.#pose.rotation = Math.fround(this.#pose.rotation + this.angularVelocity * dt);
  }

  addShape(): Shape<T> {
    throw new Error('Not in this fake');
  }

  get centerOfMass(): Vec2 {
    return { ...this.position };
  }

  /** Every body is 1 m wide and high here. */
  get bounds(): Rect {
    return { x: this.position.x - 0.5, y: this.position.y - 0.5, width: 1, height: 1 };
  }

  velocityAt(): Vec2 {
    return { ...this.velocity };
  }

  moveTo(x: number, y: number, rotation = this.rotation): void {
    this.velocity.x = (x - this.#pose.x) * 60;
    this.velocity.y = (y - this.#pose.y) * 60;
    this.angularVelocity = (rotation - this.#pose.rotation) * 60;
  }
  applyForce(): void {}
  applyForceAt(): void {}
  applyImpulseAt(): void {}
  applyAngularImpulse(): void {}
  applyBuoyancy(): void {}
  applyWind(): void {}

  applyImpulse(x: number, y: number): void {
    if (!this.alive) return;
    this.velocity.x += x / this.mass;
    this.velocity.y += y / this.mass;
  }

  applyTorque(): void {}

  teleport(x: number, y: number, rotation = this.#pose.rotation): void {
    if (!this.alive) return;
    this.teleports += 1;
    this.#pose.x = Math.fround(x);
    this.#pose.y = Math.fround(y);
    this.#pose.rotation = Math.fround(rotation);
    Object.assign(this.#previous, this.#pose);
  }

  interpolate(alpha: number, out: Pose): void {
    const from = this.#previous;
    out.x = from.x + (this.#pose.x - from.x) * alpha;
    out.y = from.y + (this.#pose.y - from.y) * alpha;
    out.rotation = from.rotation + (this.#pose.rotation - from.rotation) * alpha;
  }

  onContact(listener: ContactListener<T>): () => void {
    return this.#listen('begin', listener);
  }

  onContactEnd(listener: ContactListener<T>): () => void {
    return this.#listen('end', listener);
  }

  onHit(listener: HitListener<T>): () => void {
    return this.#listen('hit', listener);
  }

  #listen(event: Event, listener: HitListener<T>): () => void {
    const entry = { event, listener };
    this.#listeners.push(entry);
    return () => {
      const index = this.#listeners.indexOf(entry);
      if (index >= 0) this.#listeners.splice(index, 1);
    };
  }

  notify(event: Event, otherBody: FakeBody<T>): void {
    const contact: Hit<T> = {
      other: otherBody.owner,
      otherBody,
      shape: 0,
      otherShape: 0,
      normal: { x: 0, y: 1 },
      isTrigger: false,
      point: { x: 0, y: 0 },
      speed: 5,
    };
    for (const entry of [...this.#listeners]) {
      if (entry.event === event) entry.listener(otherBody.owner, contact);
    }
  }

  destroy(): void {
    if (!this.alive) return;
    this.alive = false;
    this.world.remove(this);
  }
}
