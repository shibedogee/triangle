// Loads Box2D, compiled to WebAssembly together with shim.c. The interfaces and layouts below
// describe that file.

/** `simd` is about a third faster. `scalar` is for browsers without 128-bit SIMD. */
export type Box2DFlavor = 'simd' | 'scalar';

/**
 * The functions of shim.c. A world is an address, a body is a slot number that the caller picks,
 * and booleans are 0 or 1. Nothing is checked here: callers pass finite numbers and live slots.
 */
export interface Box2DApi {
  /** Returns 0 when there are already 128 worlds. */
  createWorld(gravityX: number, gravityY: number): number;
  destroyWorld(world: number): void;
  setGravity(world: number, x: number, y: number): void;
  getAwakeCount(world: number): number;
  getTouchingCount(world: number): number;
  /** The address of the first `BodyState`. It can change when a body is created. */
  getBodyStates(world: number): number;
  /** The address of the first `ContactEvent` of the last step. */
  getContactEvents(world: number): number;
  /** Returns the number of contact events. */
  step(world: number, seconds: number, subSteps: number): number;
  /** Slower hits are not reported. m/s. */
  setHitSpeed(world: number, speed: number): void;
  /** Hits of the last step, and the address of the first `HitEvent`. */
  getHitCount(world: number): number;
  getHitEvents(world: number): number;
  /** Joints that had to hold more than they can in the last step, and the address of their slots. */
  getStrainedCount(world: number): number;
  getStrainedJoints(world: number): number;
  /** The address where functions with several numbers as a result leave them, as floats. */
  getOutput(): number;

  /** Says which shapes the next queries are about. `ignored` is a slot, or below 0 for none. */
  defineFilter(maskLow: number, maskHigh: number, ignored: number, withSensors: number): void;
  /**
   * Returns the number of `RayHit`s at `getRayHits`: at most the nearest one, or with `all` every
   * one in any order.
   */
  castRay(
    world: number,
    fromX: number,
    fromY: number,
    deltaX: number,
    deltaY: number,
    all: number,
  ): number;
  /** Moves the points of `reservePoints` with a rounding around them. Returns 0 or 1 hits. */
  castShape(
    world: number,
    fromX: number,
    fromY: number,
    deltaX: number,
    deltaY: number,
    pointCount: number,
    radius: number,
  ): number;
  /** It can change with each query. */
  getRayHits(): number;
  /** Returns how many slots of bodies that touch the shape are at `getFound`. */
  overlapShape(world: number, x: number, y: number, pointCount: number, radius: number): number;
  getFound(): number;
  explode(
    world: number,
    x: number,
    y: number,
    radius: number,
    falloff: number,
    impulse: number,
    maskLow: number,
    maskHigh: number,
  ): void;
  /** The address of the one `Mover`, which `moveMover` reads and changes. */
  getMover(): number;
  moveMover(world: number, seconds: number): void;

  /** `type` is a number from `bodyType` and `flags` a sum of numbers from `bodyFlag`. */
  createBody(
    world: number,
    slot: number,
    type: number,
    x: number,
    y: number,
    rotation: number,
    flags: number,
    gravityScale: number,
    linearDamping: number,
    angularDamping: number,
  ): void;
  /** The slot may be used again after two more steps, when its last contact events are read. */
  destroyBody(world: number, slot: number): void;
  /** Must follow the last added shape. Returns the mass. */
  updateMass(world: number, slot: number): number;
  /** `parts` is a sum of numbers from `teleportPart`, and says which of the others to use. */
  teleport(
    world: number,
    slot: number,
    parts: number,
    x: number,
    y: number,
    rotation: number,
  ): void;
  setVelocity(world: number, slot: number, x: number, y: number): void;
  setAngularVelocity(world: number, slot: number, angularVelocity: number): void;
  setGravityScale(world: number, slot: number, gravityScale: number): void;
  setBodyType(world: number, slot: number, type: number): void;
  setDamping(world: number, slot: number, linear: number, angular: number): void;
  setFixedRotation(world: number, slot: number, isFixed: number): void;
  setBullet(world: number, slot: number, isBullet: number): void;
  setEnabled(world: number, slot: number, isEnabled: number): void;
  /** Reports hits from now on, for the shapes that the body has now. */
  enableHits(world: number, slot: number): void;
  /** Sets the velocity that brings the body to a place within `seconds`. */
  moveTo(
    world: number,
    slot: number,
    x: number,
    y: number,
    rotation: number,
    seconds: number,
  ): void;
  /** Writes x and y to the output. */
  getVelocityAt(world: number, slot: number, x: number, y: number): void;
  /** Writes x and y to the output. */
  getCenterOfMass(world: number, slot: number): void;
  /** Writes the smallest x and y and the largest x and y to the output. */
  getBounds(world: number, slot: number): void;
  applyForce(world: number, slot: number, x: number, y: number): void;
  applyForceAt(
    world: number,
    slot: number,
    x: number,
    y: number,
    pointX: number,
    pointY: number,
  ): void;
  applyTorque(world: number, slot: number, torque: number): void;
  applyImpulse(world: number, slot: number, x: number, y: number): void;
  applyImpulseAt(
    world: number,
    slot: number,
    x: number,
    y: number,
    pointX: number,
    pointY: number,
  ): void;
  applyAngularImpulse(world: number, slot: number, impulse: number): void;
  applyBuoyancy(
    world: number,
    slot: number,
    surfaceY: number,
    density: number,
    flowX: number,
    linearDrag: number,
    angularDrag: number,
  ): void;
  applyWind(world: number, slot: number, x: number, y: number, drag: number, lift: number): void;
  isAwake(world: number, slot: number): number;
  setAwake(world: number, slot: number, awake: number): void;

  /** Sets the material and the filter of the shapes that are added next. */
  defineShape(
    density: number,
    friction: number,
    bounce: number,
    rollingResistance: number,
    surfaceSpeed: number,
    isSensor: number,
    oneWay: number,
    categoryLow: number,
    categoryHigh: number,
    maskLow: number,
    maskHigh: number,
  ): void;
  /**
   * The functions that add a shape return the number that stands for it in the functions below,
   * or 0 when Box2D refuses it. `index` is what events and queries call the shape.
   */
  addCircle(
    world: number,
    slot: number,
    index: number,
    x: number,
    y: number,
    radius: number,
  ): number;
  addBox(
    world: number,
    slot: number,
    index: number,
    x: number,
    y: number,
    angle: number,
    halfWidth: number,
    halfHeight: number,
  ): number;
  addCapsule(
    world: number,
    slot: number,
    index: number,
    x: number,
    y: number,
    angle: number,
    halfLength: number,
    radius: number,
  ): number;
  /** Returns the address where the points of the next polygon or chain go, as pairs of floats. */
  reservePoints(count: number): number;
  addPolygon(
    world: number,
    slot: number,
    index: number,
    x: number,
    y: number,
    angle: number,
    pointCount: number,
  ): number;
  addChain(
    world: number,
    slot: number,
    index: number,
    x: number,
    y: number,
    angle: number,
    pointCount: number,
    isLoop: number,
  ): number;
  /** Also call it for the shapes of a body that was destroyed, to free their numbers. */
  destroyShape(world: number, shape: number): void;
  setShapeMaterial(
    world: number,
    shape: number,
    friction: number,
    bounce: number,
    rollingResistance: number,
    surfaceSpeed: number,
  ): void;
  /** Call `updateMass` after it. */
  setShapeDensity(world: number, shape: number, density: number): void;
  setShapeFilter(
    world: number,
    shape: number,
    categoryLow: number,
    categoryHigh: number,
    maskLow: number,
    maskHigh: number,
  ): void;
  shapeContains(world: number, shape: number, x: number, y: number): number;
  /** Writes x and y to the output. */
  getNearestPoint(world: number, shape: number, x: number, y: number): void;

  /** The address of the `JointSettings` that `createJoint` reads. */
  getJointSettings(): number;
  /** `joint` is a free slot that the caller picks, `kind` is from `jointKind`. A slot below 0 is the world. */
  createJoint(world: number, joint: number, kind: number, slotA: number, slotB: number): void;
  /** Must not be called after one of its bodies was destroyed, which destroys the joint. */
  destroyJoint(world: number, joint: number): void;
  getJointValue(world: number, joint: number): number;
  getJointForce(world: number, joint: number): number;
  setMotorSpeed(world: number, joint: number, speed: number): void;
  setLimits(world: number, joint: number, hasLimits: number, lower: number, upper: number): void;
  setRestLength(world: number, joint: number, length: number): void;
  setTarget(world: number, joint: number, x: number, y: number): void;
}

export const bodyType = { static: 0, kinematic: 1, dynamic: 2 } as const;
export const bodyFlag = { fixedRotation: 1, bullet: 2, canSleep: 4 } as const;
export const teleportPart = { x: 1, y: 2, rotation: 4 } as const;
export const contactFlag = { began: 1, isSensor: 2 } as const;
export const jointKind = {
  revolute: 0,
  distance: 1,
  prismatic: 2,
  weld: 3,
  wheel: 4,
  mouse: 5,
} as const;
export const moverFlag = { grounded: 1, onWall: 2, onCeiling: 4 } as const;

// Where each field of a C struct is, counted in 4-byte numbers. `size` is the whole struct.

/** All are floats. The `previous` ones are from before the last step. */
export const bodyState = {
  x: 0,
  y: 1,
  rotation: 2,
  previousX: 3,
  previousY: 4,
  previousRotation: 5,
  velocityX: 6,
  velocityY: 7,
  angularVelocity: 8,
  size: 9,
} as const;

/** The normal is two floats and points from A to B. The others are integers. */
export const contactEvent = {
  slotA: 0,
  shapeA: 1,
  slotB: 2,
  shapeB: 3,
  flags: 4,
  normalX: 5,
  normalY: 6,
  size: 7,
} as const;

/** `slot` and `shape` are integers, the others floats. `fraction` is the part of the ray. */
export const rayHit = {
  slot: 0,
  shape: 1,
  x: 2,
  y: 3,
  normalX: 4,
  normalY: 5,
  fraction: 6,
  size: 7,
} as const;

/** The slots and shapes are integers, the others floats. The normal points from A to B. */
export const hitEvent = {
  slotA: 0,
  shapeA: 1,
  slotB: 2,
  shapeB: 3,
  normalX: 4,
  normalY: 5,
  x: 6,
  y: 7,
  speed: 8,
  size: 9,
} as const;

/** `collide`, `hasLimits` and `hasMotor` are integers, the others floats. */
export const jointSetting = {
  anchorAX: 0,
  anchorAY: 1,
  angleA: 2,
  anchorBX: 3,
  anchorBY: 4,
  angleB: 5,
  collide: 6,
  breakForce: 7,
  hertz: 8,
  damping: 9,
  hasLimits: 10,
  lower: 11,
  upper: 12,
  hasMotor: 13,
  motorSpeed: 14,
  maxMotor: 15,
  length: 16,
  size: 17,
} as const;

/** `droppedSlot`, `flags` and `groundSlot` are integers, the others floats. */
export const mover = {
  radius: 0,
  halfLength: 1,
  minGroundNormal: 2,
  snap: 3,
  droppedSlot: 4,
  x: 5,
  y: 6,
  velocityX: 7,
  velocityY: 8,
  flags: 9,
  groundSlot: 10,
  groundNormalX: 11,
  groundNormalY: 12,
} as const;

/** One copy of the module. It can hold up to 128 worlds, which don't affect each other. */
export interface Box2D {
  readonly flavor: Box2DFlavor;
  readonly api: Box2DApi;
  /**
   * The module's memory. Growing it makes new arrays and empties the old ones, so read these
   * again after each call into the module. The index of an address is `address / 4`.
   */
  readonly floats: Float32Array<ArrayBuffer>;
  readonly integers: Int32Array<ArrayBuffer>;
}

export interface LoadOptions {
  /** Default: `simd` where it works. */
  readonly flavor?: Box2DFlavor;
  /** The .wasm file of that flavor. Default: it is fetched. */
  readonly bytes?: Uint8Array<ArrayBuffer>;
}

export async function loadBox2D(options: LoadOptions = {}): Promise<Box2D> {
  const flavor = options.flavor ?? (supportsSimd() ? 'simd' : 'scalar');
  const module = await (options.bytes ? WebAssembly.compile(options.bytes) : fetchModule(flavor));
  return instantiate(module, flavor);
}

function supportsSimd(): boolean {
  // A module with one function: i32.const 0, i8x16.splat, i8x16.popcnt.
  return WebAssembly.validate(
    new Uint8Array([
      0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0,
      10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
    ]),
  );
}

async function fetchModule(flavor: Box2DFlavor): Promise<WebAssembly.Module> {
  // Bundlers find the files by these exact expressions.
  const url =
    flavor === 'simd'
      ? new URL('../dist/box2d-simd.wasm', import.meta.url)
      : new URL('../dist/box2d-scalar.wasm', import.meta.url);

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Could not load the physics engine from ${url}: HTTP ${response.status}.`);
  }
  // Streaming is faster, but browsers refuse it when the server sends another type.
  return response.headers.get('content-type')?.split(';')[0] === 'application/wasm'
    ? WebAssembly.compileStreaming(response)
    : WebAssembly.compile(await response.arrayBuffer());
}

async function instantiate(module: WebAssembly.Module, flavor: Box2DFlavor): Promise<Box2D> {
  const instance = await WebAssembly.instantiate(module, {
    env: { emscripten_notify_memory_growth: updateViews },
  });
  const exports = instance.exports as unknown as Box2DApi & {
    readonly memory: WebAssembly.Memory;
    _initialize(): void;
  };

  const box2d = {
    flavor,
    api: exports,
    floats: new Float32Array(exports.memory.buffer),
    integers: new Int32Array(exports.memory.buffer),
  };
  function updateViews(): void {
    box2d.floats = new Float32Array(exports.memory.buffer);
    box2d.integers = new Int32Array(exports.memory.buffer);
  }

  exports._initialize();
  return box2d;
}
