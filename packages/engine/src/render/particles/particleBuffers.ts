import { Buffer, BufferUsage, Geometry, type WebGLRenderer, type WebGPURenderer } from 'pixi.js';
import { PARTICLE_SIZE, type ParticleChunk } from '../types.ts';
import { ATTRIBUTES } from './module.ts';

/** After this many pictures without a chunk, its buffer is given back. */
const PATIENCE = 120;

interface Written {
  readonly buffer: Buffer;
  readonly geometry: Geometry;
  /** How much of the chunk is in the buffer. */
  count: number;
  version: number;
  /** The last picture with it. */
  used: number;
}

/** Keeps particles in buffers of the GPU, where each is written only once. */
export class ParticleBuffers {
  readonly #renderer: WebGLRenderer | WebGPURenderer;
  readonly #chunks = new Map<ParticleChunk, Written>();
  readonly #corners = new Buffer({
    data: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    usage: BufferUsage.VERTEX | BufferUsage.COPY_DST,
  });
  readonly #indices = new Buffer({
    data: new Uint32Array([0, 1, 2, 0, 2, 3]),
    usage: BufferUsage.INDEX | BufferUsage.COPY_DST,
  });
  #picture = 0;

  constructor(renderer: WebGLRenderer | WebGPURenderer) {
    this.#renderer = renderer;
  }

  /** Writes what is new, and returns what to draw. */
  geometryOf(chunk: ParticleChunk): Geometry {
    let written = this.#chunks.get(chunk);
    if (written === undefined) this.#chunks.set(chunk, (written = this.#make(chunk)));
    const start = written.version === chunk.version ? written.count : 0;
    if (start < chunk.count) {
      const part = chunk.data.subarray(start * PARTICLE_SIZE, chunk.count * PARTICLE_SIZE);
      this.#renderer.buffer.write(written.buffer, part, start * PARTICLE_SIZE * 4);
    }
    written.count = chunk.count;
    written.version = chunk.version;
    written.used = this.#picture;
    return written.geometry;
  }

  #make({ data, count, version }: ParticleChunk): Written {
    // PixiJS fills it with all of the data when it makes the buffer on the GPU.
    const buffer = new Buffer({ data, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST, label: 'particles' });
    const isWebGl = 'gl' in this.#renderer;
    const name = (location: number): string => (isWebGl ? `_p2vs_location${location}` : ATTRIBUTES[location]!);
    const own = { buffer, format: 'float32x4', stride: PARTICLE_SIZE * 4, instance: true } as const;
    const geometry = new Geometry({
      attributes: {
        [name(0)]: { buffer: this.#corners, format: 'float32x2' },
        [name(1)]: { ...own, offset: 0 },
        [name(2)]: { ...own, offset: 16 },
      },
      indexBuffer: this.#indices,
    });
    return { buffer, geometry, count, version, used: this.#picture };
  }

  endPicture(): void {
    this.#picture += 1;
    for (const [chunk, { buffer, geometry, used }] of this.#chunks) {
      if (this.#picture - used <= PATIENCE) continue;
      this.#chunks.delete(chunk);
      geometry.destroy();
      buffer.destroy();
    }
  }

  destroy(): void {
    for (const { buffer, geometry } of this.#chunks.values()) {
      geometry.destroy();
      buffer.destroy();
    }
    this.#chunks.clear();
    this.#corners.destroy();
    this.#indices.destroy();
  }
}
