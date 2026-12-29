import { colorAt } from '../color.ts';
import { rampAt } from '../math.ts';
import type { Texture } from '../render/types.ts';
import type { Affine } from './affine.ts';
import type { DrawList } from './draw-list.ts';
import type { ParticleLook, ParticleStore } from './particle-store.ts';
import { onGrid } from './pixel-grid.ts';
import { MeshBuilder, packColor } from './quads.ts';

/** How many numbers there are for each particle, and which is where. */
const FIELDS = 9;
const X = 0;
const Y = 1;
const VELOCITY_X = 2;
const VELOCITY_Y = 3;
const TURN = 4;
const SPIN = 5;
const AGE = 6;
const LIFE = 7;
const PICTURE = 8;

/** Particles that are moved here, and drawn as meshes that change in each frame. */
export class QuadParticles implements ParticleStore {
  readonly #textures: readonly Texture[];
  readonly #look: ParticleLook;
  /** One for each image, because a mesh has only one. */
  readonly #meshes: readonly MeshBuilder[];
  #data = new Float32Array(16 * FIELDS);
  #count = 0;
  #isBuilt = false;
  #grid = 0;

  constructor(textures: readonly Texture[], look: ParticleLook) {
    this.#textures = textures;
    this.#look = look;
    this.#meshes = textures.map(() => new MeshBuilder(false, true));
  }

  get count(): number {
    return this.#count;
  }

  add(
    x: number, y: number, velocityX: number, velocityY: number, turn: number, spin: number, life: number,
    picture: number, age: number,
  ): void {
    const start = this.#count * FIELDS;
    if (start + FIELDS > this.#data.length) {
      const larger = new Float32Array(this.#data.length * 2);
      larger.set(this.#data);
      this.#data = larger;
    }
    const data = this.#data;
    data[start + X] = x;
    data[start + Y] = y;
    data[start + VELOCITY_X] = velocityX;
    data[start + VELOCITY_Y] = velocityY;
    data[start + TURN] = turn;
    data[start + SPIN] = spin;
    data[start + AGE] = 0;
    data[start + LIFE] = life;
    data[start + PICTURE] = picture;
    this.#count += 1;
    this.#isBuilt = false;
    if (age > 0) this.#move(start, age);
  }

  #move(start: number, dt: number): void {
    const data = this.#data;
    const { x: ax, y: ay } = this.#look.acceleration;
    data[start + X]! += (data[start + VELOCITY_X]! + (ax * dt) / 2) * dt;
    data[start + Y]! += (data[start + VELOCITY_Y]! + (ay * dt) / 2) * dt;
    data[start + VELOCITY_X]! += ax * dt;
    data[start + VELOCITY_Y]! += ay * dt;
    data[start + TURN]! += data[start + SPIN]! * dt;
    data[start + AGE]! += dt;
  }

  /** The ones that stay keep their order. */
  move(dt: number): void {
    const data = this.#data;
    let kept = 0;
    for (let index = 0; index < this.#count; index++) {
      const start = index * FIELDS;
      this.#move(start, dt);
      if (data[start + AGE]! >= data[start + LIFE]!) continue;
      if (kept !== index) data.copyWithin(kept * FIELDS, start, start + FIELDS);
      kept += 1;
    }
    this.#count = kept;
    this.#isBuilt = false;
  }

  clear(): void {
    this.#count = 0;
    this.#isBuilt = false;
  }

  draw(list: DrawList, at: Readonly<Affine>, z: number): void {
    if (!this.#isBuilt || this.#grid !== list.grid) this.#build(list.grid);
    for (const mesh of this.#meshes) list.mesh(mesh, at, z, 0xffffff, 1, this.#look.blend);
  }

  /** `grid` is as in `Eye`. */
  #build(grid: number): void {
    this.#isBuilt = true;
    this.#grid = grid;
    const data = this.#data;
    const look = this.#look;
    this.#meshes.forEach((mesh, index) => mesh.begin(this.#textures[index]!));
    const frames = this.#textures.map(({ width, height }) => ({ x: 0, y: 0, width, height }));
    for (let index = 0; index < this.#count; index++) {
      const start = index * FIELDS;
      const age = data[start + AGE]! / data[start + LIFE]!;
      const picture = data[start + PICTURE]!;
      const frame = frames[picture]!;
      const size = rampAt(look.size, age);
      // The longer side has the size.
      const scale = size / Math.max(frame.width, frame.height);
      const width = frame.width * scale;
      const height = frame.height * scale;
      const turn = data[start + TURN]!;
      const cos = turn === 0 ? 1 : Math.cos(turn);
      const sin = turn === 0 ? 0 : Math.sin(turn);
      const left = data[start + X]! - (width * cos - height * sin) / 2;
      const top = data[start + Y]! - (width * sin + height * cos) / 2;
      const isOnGrid = grid > 0 && turn === 0;
      this.#meshes[picture]!.quad(
        width * cos, width * sin, -height * sin, height * cos,
        isOnGrid ? onGrid(left, grid) : left,
        isOnGrid ? onGrid(top, grid) : top,
        frame,
        packColor(colorAt(look.color, age), rampAt(look.alpha, age)),
      );
    }
    for (const mesh of this.#meshes) mesh.end();
  }
}
