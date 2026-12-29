import { rayHit } from '@triangle/box2d';
import { toVec2 } from '../math.ts';
import type { BodyStore } from './body-store.ts';
import type { PhysicsBody } from './body.ts';
import { finite, length, notNegative } from './checks.ts';
import { castPoints, writePoints } from './shapes.ts';
import type { Body, ExplosionDef, QueryFilter, RayHit, ShapeGeometry } from './types.ts';

type Filter<T> = QueryFilter<Body<T>>;

/** Questions about what is where in one world. */
export class Queries<T> {
  readonly #bodies: BodyStore<T>;

  constructor(bodies: BodyStore<T>) {
    this.#bodies = bodies;
  }

  castRay(
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    filter: Filter<T> | undefined,
    all: boolean,
  ): RayHit<T>[] {
    const [deltaX, deltaY] = way(fromX, fromY, toX, toY);
    if (!this.#bodies.alive || (deltaX === 0 && deltaY === 0)) return [];
    this.#define(filter);
    const { box2d, world } = this.#bodies;
    const count = box2d.api.castRay(world, fromX, fromY, deltaX, deltaY, all ? 1 : 0);
    return this.#readHits(count, Math.hypot(deltaX, deltaY));
  }

  castShape(
    shape: ShapeGeometry,
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    filter: Filter<T> | undefined,
  ): RayHit<T> | null {
    const [deltaX, deltaY] = way(fromX, fromY, toX, toY);
    const { points, radius } = castPoints(shape);
    if (!this.#bodies.alive) return null;
    this.#define(filter);
    const { box2d, world } = this.#bodies;
    writePoints(box2d, points);
    const count = box2d.api.castShape(world, fromX, fromY, deltaX, deltaY, points.length, radius);
    return this.#readHits(count, Math.hypot(deltaX, deltaY))[0] ?? null;
  }

  /** The owners of the bodies that touch a shape, each once. */
  overlap(shape: ShapeGeometry | null, x: number, y: number, filter: Filter<T> | undefined): T[] {
    finite(x, 'x');
    finite(y, 'y');
    const { points, radius } = shape === null ? { points: [[0, 0] as const], radius: 0 } : castPoints(shape);
    if (!this.#bodies.alive) return [];
    this.#define(filter);
    const { box2d, world } = this.#bodies;
    writePoints(box2d, points);
    const count = box2d.api.overlapShape(world, x, y, points.length, radius);
    const start = box2d.api.getFound() / 4;
    return Array.from(box2d.integers.subarray(start, start + count), (slot) => this.#bodies.get(slot).owner);
  }

  explode({ position, radius, falloff = 0, impulse, collidesWith }: ExplosionDef): void {
    const { x, y } = toVec2(position);
    finite(x, 'position.x');
    finite(y, 'position.y');
    length(radius, 'radius');
    notNegative(falloff, 'falloff');
    finite(impulse, 'impulse');
    if (!this.#bodies.alive) return;
    const { box2d, world, categories } = this.#bodies;
    const { low, high } = categories.find(collidesWith, 'collidesWith');
    box2d.api.explode(world, x, y, radius, falloff, impulse, low, high);
  }

  #define({ collidesWith, ignore, triggers = false }: Filter<T> = {}): void {
    const { box2d, categories } = this.#bodies;
    const { low, high } = categories.find(collidesWith, 'collidesWith');
    const ignored = ignore?.alive ? (ignore as PhysicsBody<T>).slot : -1;
    box2d.api.defineFilter(low, high, ignored, triggers ? 1 : 0);
  }

  #readHits(count: number, distance: number): RayHit<T>[] {
    const { box2d } = this.#bodies;
    const { floats, integers } = box2d;
    const start = box2d.api.getRayHits() / 4;
    const hits = Array.from({ length: count }, (_, i): RayHit<T> => {
      const index = start + i * rayHit.size;
      const body = this.#bodies.get(integers[index + rayHit.slot]!);
      return {
        other: body.owner,
        body,
        shape: body.indexOfShape(integers[index + rayHit.shape]!),
        x: floats[index + rayHit.x]!,
        y: floats[index + rayHit.y]!,
        normal: { x: floats[index + rayHit.normalX]!, y: floats[index + rayHit.normalY]! },
        distance: floats[index + rayHit.fraction]! * distance,
      };
    });
    return hits.sort((one, other) => one.distance - other.distance);
  }
}

function way(fromX: number, fromY: number, toX: number, toY: number): [x: number, y: number] {
  return [
    Math.fround(finite(toX - finite(fromX, 'fromX'), 'toX - fromX')),
    Math.fround(finite(toY - finite(fromY, 'fromY'), 'toY - fromY')),
  ];
}
