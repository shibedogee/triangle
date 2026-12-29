import type { Ramp } from '../math.ts';
import { PARTICLE_SIZE, type ParticleChunk, type ParticleField, type Texture } from '../render/types.ts';
import type { Affine } from './affine.ts';
import type { DrawList } from './draw-list.ts';
import type { ParticleLook, ParticleStore } from './particle-store.ts';

/** Particles in a buffer. An emitter that may have more gets several, which are filled one by one. */
const LARGEST_CHUNK = 16384;
const SMALLEST_CHUNK = 64;
/** Which number of a particle is where. */
const X = 0;
const Y = 1;
const VELOCITY_X = 2;
const VELOCITY_Y = 3;
const BIRTH = 6;
/** The GPU counts in 32-bit numbers, which are too coarse for a time that is much later than this. */
const LATEST = 512;

/** Particles that came to life one after the other. */
class Chunk implements ParticleChunk {
  readonly data: Float32Array<ArrayBuffer>;
  count = 0;
  version = 0;
  living = 0;
  /** When each of them is gone. */
  readonly #ends: Float64Array;
  /** Before this, none of the living ones is gone. */
  #nextEnd = Infinity;
  /** Around where they came to life. */
  minX = Infinity;
  minY = Infinity;
  maxX = -Infinity;
  maxY = -Infinity;
  /** The square of the highest speed, and the longest life. */
  #speed = 0;
  #life = 0;

  constructor(size: number) {
    this.data = new Float32Array(size * PARTICLE_SIZE);
    this.#ends = new Float64Array(size);
  }

  get isFull(): boolean {
    return this.count === this.#ends.length;
  }

  empty(): void {
    this.count = this.living = this.#speed = this.#life = 0;
    this.#nextEnd = this.minX = this.minY = Infinity;
    this.maxX = this.maxY = -Infinity;
    this.version += 1;
  }

  add(x: number, y: number, velocityX: number, velocityY: number, turn: number, spin: number, birth: number, life: number): void {
    const { data } = this;
    let at = this.count * PARTICLE_SIZE;
    data[at++] = x;
    data[at++] = y;
    data[at++] = velocityX;
    data[at++] = velocityY;
    data[at++] = turn;
    data[at++] = spin;
    data[at++] = birth;
    data[at] = life;
    this.#ends[this.count] = birth + life;
    this.count += 1;
    this.living += 1;
    if (birth + life < this.#nextEnd) this.#nextEnd = birth + life;
    if (life > this.#life) this.#life = life;
    this.#cover(x, y, velocityX, velocityY);
  }

  /** A burst does this for each of its particles, and comparing is several times faster than `Math.min` and `Math.hypot`. */
  #cover(x: number, y: number, velocityX: number, velocityY: number): void {
    if (x < this.minX) this.minX = x;
    if (y < this.minY) this.minY = y;
    if (x > this.maxX) this.maxX = x;
    if (y > this.maxY) this.maxY = y;
    const speed = velocityX * velocityX + velocityY * velocityY;
    if (speed > this.#speed) this.#speed = speed;
  }

  /** How far any of them gets from where it came to life. */
  reach(acceleration: number): number {
    return (Math.sqrt(this.#speed) + (acceleration * this.#life) / 2) * this.#life;
  }

  /** Counts the living ones. */
  expire(time: number): void {
    if (time < this.#nextEnd) return;
    const ends = this.#ends;
    let living = 0;
    let next = Infinity;
    for (let index = 0; index < this.count; index++) {
      const end = ends[index]!;
      if (end <= time) continue;
      living += 1;
      if (end < next) next = end;
    }
    this.living = living;
    this.#nextEnd = next;
  }

  /** Counts all times from `seconds` later. */
  shift(seconds: number): void {
    for (let index = 0; index < this.count; index++) {
      this.data[index * PARTICLE_SIZE + BIRTH]! -= seconds;
      this.#ends[index]! -= seconds;
    }
    this.#nextEnd -= seconds;
    this.version += 1;
  }

  /**
   * Lets another acceleration act on them from `time` on. They are written as if it had acted all
   * along, and as if they had come to life at such a place and speed that they are where they are.
   */
  accelerate(changeX: number, changeY: number, time: number): void {
    const { data } = this;
    this.minX = this.minY = Infinity;
    this.maxX = this.maxY = -Infinity;
    this.#speed = 0;
    for (let start = 0; start < this.count * PARTICLE_SIZE; start += PARTICLE_SIZE) {
      const age = time - data[start + BIRTH]!;
      data[start + X]! += (changeX * age * age) / 2;
      data[start + Y]! += (changeY * age * age) / 2;
      data[start + VELOCITY_X]! -= changeX * age;
      data[start + VELOCITY_Y]! -= changeY * age;
      this.#cover(data[start + X]!, data[start + Y]!, data[start + VELOCITY_X]!, data[start + VELOCITY_Y]!);
    }
    this.version += 1;
  }
}

/** The particles that have the same image. */
class Field implements ParticleField {
  readonly texture: Texture;
  /** The oldest first. New particles go into the last. */
  chunks: Chunk[] = [];
  time = 0;
  acceleration = { x: 0, y: 0 };
  size: Ramp = 0;
  color: number | readonly number[] = 0xffffff;
  alpha: Ramp = 1;
  minX = 0;
  minY = 0;
  maxX = 0;
  maxY = 0;

  constructor(texture: Texture) {
    this.texture = texture;
  }

  measure(): void {
    const acceleration = Math.hypot(this.acceleration.x, this.acceleration.y);
    const largest = typeof this.size === 'number' ? this.size : Math.max(...this.size);
    this.minX = this.minY = Infinity;
    this.maxX = this.maxY = -Infinity;
    for (const chunk of this.chunks) {
      // From its middle to a corner, however it is turned.
      const room = chunk.reach(acceleration) + largest * Math.SQRT1_2;
      this.minX = Math.min(this.minX, chunk.minX - room);
      this.minY = Math.min(this.minY, chunk.minY - room);
      this.maxX = Math.max(this.maxX, chunk.maxX + room);
      this.maxY = Math.max(this.maxY, chunk.maxY + room);
    }
  }
}

/**
 * Particles that the graphics card moves. Each is written once, when it comes to life: where it is
 * then, how fast, and so on. From that and the time, the shader works out the rest in each frame, so
 * the ones that exist cost next to nothing here.
 */
export class FieldParticles implements ParticleStore {
  readonly #look: ParticleLook;
  readonly #fields: readonly Field[];
  readonly #chunkSize: number;
  /** Empty ones, to use again. */
  readonly #spare: Chunk[] = [];
  #count = 0;
  #time = 0;
  /** What acts on the particles as they are written. */
  readonly #acceleration: { x: number; y: number };

  constructor(textures: readonly Texture[], max: number, look: ParticleLook) {
    this.#look = look;
    this.#fields = textures.map((texture) => new Field(texture));
    this.#chunkSize = Math.min(Math.max(max, SMALLEST_CHUNK), LARGEST_CHUNK);
    this.#acceleration = { x: look.acceleration.x, y: look.acceleration.y };
  }

  get count(): number {
    return this.#count;
  }

  add(
    x: number, y: number, velocityX: number, velocityY: number, turn: number, spin: number, life: number,
    picture: number, age: number,
  ): void {
    this.#accelerate();
    const { chunks } = this.#fields[picture]!;
    let chunk = chunks.at(-1);
    if (chunk === undefined || chunk.isFull) chunks.push((chunk = this.#spare.pop() ?? new Chunk(this.#chunkSize)));
    chunk.add(x, y, velocityX, velocityY, turn, spin, this.#time - age, life);
    this.#count += 1;
  }

  move(dt: number): void {
    this.#accelerate();
    this.#time += dt;
    this.#count = 0;
    for (const { chunks } of this.#fields) {
      for (let index = 0; index < chunks.length; index++) {
        const chunk = chunks[index]!;
        chunk.expire(this.#time);
        this.#count += chunk.living;
        if (chunk.living > 0) continue;
        chunks.splice(index--, 1);
        this.#keep(chunk);
      }
    }
    if (this.#count === 0) this.#time = 0;
    if (this.#time <= LATEST) return;
    for (const { chunks } of this.#fields) for (const chunk of chunks) chunk.shift(this.#time);
    this.#time = 0;
  }

  clear(): void {
    for (const { chunks } of this.#fields) for (const chunk of chunks.splice(0)) this.#keep(chunk);
    this.#count = 0;
  }

  draw(list: DrawList, at: Readonly<Affine>, z: number): void {
    this.#accelerate();
    const { size, color, alpha, blend } = this.#look;
    for (const field of this.#fields) {
      if (field.chunks.length === 0) continue;
      field.time = this.#time;
      field.acceleration = this.#acceleration;
      field.size = size;
      field.color = color;
      field.alpha = alpha;
      field.measure();
      list.particles(field, at, z, blend);
    }
  }

  #keep(chunk: Chunk): void {
    chunk.empty();
    // One that is filled next, and one for the time until the oldest is empty.
    if (this.#spare.length < 2) this.#spare.push(chunk);
  }

  /** Sees whether a script has changed the acceleration. */
  #accelerate(): void {
    const { x, y } = this.#look.acceleration;
    const before = this.#acceleration;
    if (x === before.x && y === before.y) return;
    for (const { chunks } of this.#fields) for (const chunk of chunks) chunk.accelerate(x - before.x, y - before.y, this.#time);
    before.x = x;
    before.y = y;
  }
}
