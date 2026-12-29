import type { Rect } from '../math.ts';
import type { Frame, Mesh, Texture } from '../render/types.ts';

/** 0xRRGGBB and 0 to 1, as the bytes red, green, blue, alpha in memory. */
export function packColor(color: number, alpha: number): number {
  const opacity = Math.round(Math.min(Math.max(alpha, 0), 1) * 255);
  return ((opacity << 24) | ((color & 0xff) << 16) | (color & 0xff00) | ((color >> 16) & 0xff)) >>> 0;
}

/**
 * Triangles that are written anew, or added to, by the engine: shapes, particles, tiles, letters.
 * Call `begin`, add what there is, and `end`.
 */
export class MeshBuilder implements Mesh {
  texture: Texture | null = null;
  vertexCount = 0;
  indexCount = 0;
  positions = new Float32Array(8);
  uvs = new Float32Array(8);
  clamps: Float32Array<ArrayBuffer> | null = null;
  colors: Uint32Array<ArrayBuffer> | null = null;
  indices = new Uint32Array(6);
  isQuads = true;
  minX = 0;
  minY = 0;
  maxX = 0;
  maxY = 0;
  version = 0;

  /** `parts` is whether only parts of the texture are shown, and `colored` whether corners have colors. */
  constructor(parts: boolean, colored: boolean) {
    if (parts) this.clamps = new Float32Array(16);
    if (colored) this.colors = new Uint32Array(4);
  }

  begin(texture: Texture | null): this {
    this.texture = texture;
    this.vertexCount = 0;
    this.indexCount = 0;
    this.isQuads = true;
    this.minX = Infinity;
    this.minY = Infinity;
    this.maxX = -Infinity;
    this.maxY = -Infinity;
    return this;
  }

  end(): void {
    this.version += 1;
    if (this.vertexCount === 0) this.minX = this.minY = this.maxX = this.maxY = 0;
  }

  /** Around all corners, or null if there are none. */
  get bounds(): Rect | null {
    const { minX, minY, maxX, maxY } = this;
    return this.indexCount === 0
      ? null
      : { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }

  /** Makes room and returns the number of the first new corner. */
  reserve(vertices: number, indices: number): number {
    const first = this.vertexCount;
    const corners = first + vertices;
    if (corners * 2 > this.positions.length) {
      const size = Math.max(corners, this.positions.length);
      this.positions = grown(this.positions, size * 2);
      this.uvs = grown(this.uvs, size * 2);
      if (this.clamps !== null) this.clamps = grown(this.clamps, size * 4);
      if (this.colors !== null) {
        const colors = new Uint32Array(size);
        colors.set(this.colors);
        this.colors = colors;
      }
    }
    if (this.indexCount + indices > this.indices.length) {
      const next = new Uint32Array(Math.max(this.indexCount + indices, this.indices.length * 2));
      next.set(this.indices);
      this.indices = next;
    }
    return first;
  }

  vertex(x: number, y: number, u: number, v: number, color: number): number {
    const index = this.vertexCount++;
    this.positions[2 * index] = x;
    this.positions[2 * index + 1] = y;
    this.uvs[2 * index] = u;
    this.uvs[2 * index + 1] = v;
    if (this.colors !== null) this.colors[index] = color;
    if (x < this.minX) this.minX = x;
    if (x > this.maxX) this.maxX = x;
    if (y < this.minY) this.minY = y;
    if (y > this.maxY) this.maxY = y;
    return index;
  }

  triangle(a: number, b: number, c: number): void {
    this.isQuads = false;
    this.#index(a, b, c);
  }

  #index(a: number, b: number, c: number): void {
    this.indices[this.indexCount++] = a;
    this.indices[this.indexCount++] = b;
    this.indices[this.indexCount++] = c;
  }

  /**
   * A rectangle with a part of the texture on it. The matrix goes from the unit square to the
   * mesh, so it can be turned and mirrored.
   */
  quad(
    a: number,
    b: number,
    c: number,
    d: number,
    x: number,
    y: number,
    frame: Frame,
    color = 0xffffffff,
    clampTo: Frame = frame,
  ): void {
    const { width = 1, height = 1 } = this.texture ?? {};
    const first = this.reserve(4, 6);
    const left = frame.x / width;
    const top = frame.y / height;
    const right = (frame.x + frame.width) / width;
    const bottom = (frame.y + frame.height) / height;
    this.vertex(x, y, left, top, color);
    this.vertex(x + a, y + b, right, top, color);
    this.vertex(x + a + c, y + b + d, right, bottom, color);
    this.vertex(x + c, y + d, left, bottom, color);
    this.#index(first, first + 1, first + 2);
    this.#index(first, first + 2, first + 3);
    if (this.clamps === null) return;
    // The centers of the outermost pixels. Filtering between them stays inside the part.
    const insetX = Math.min(0.5, clampTo.width / 2);
    const insetY = Math.min(0.5, clampTo.height / 2);
    for (let corner = first; corner < first + 4; corner++) {
      this.clamps[4 * corner] = (clampTo.x + insetX) / width;
      this.clamps[4 * corner + 1] = (clampTo.y + insetY) / height;
      this.clamps[4 * corner + 2] = (clampTo.x + clampTo.width - insetX) / width;
      this.clamps[4 * corner + 3] = (clampTo.y + clampTo.height - insetY) / height;
    }
  }
}

function grown(old: Float32Array<ArrayBuffer>, size: number): Float32Array<ArrayBuffer> {
  const next = new Float32Array(size);
  next.set(old);
  return next;
}
