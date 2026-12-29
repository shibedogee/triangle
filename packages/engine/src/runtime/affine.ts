import type { Vec2 } from '../math.ts';

/** A 2D transform: `x' = a * x + c * y + tx` and `y' = b * x + d * y + ty`. */
export interface Affine {
  a: number;
  b: number;
  c: number;
  d: number;
  tx: number;
  ty: number;
}

export interface Placement {
  x: number;
  y: number;
  rotation: number;
}

export function createAffine(): Affine {
  return { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
}

export const IDENTITY: Readonly<Affine> = Object.freeze(createAffine());

export function copyAffine(out: Affine, from: Readonly<Affine>): void {
  out.a = from.a;
  out.b = from.b;
  out.c = from.c;
  out.d = from.d;
  out.tx = from.tx;
  out.ty = from.ty;
}

export function sameAffine(one: Readonly<Affine>, other: Readonly<Affine>): boolean {
  return (
    one.a === other.a &&
    one.b === other.b &&
    one.c === other.c &&
    one.d === other.d &&
    one.tx === other.tx &&
    one.ty === other.ty
  );
}

/**
 * Sets `out` to `parent`, then a move, a rotation and a scale inside it. `skew` turns the y axis
 * further than the x axis, which makes a rectangle lean over.
 */
export function compose(
  out: Affine,
  parent: Readonly<Affine>,
  x: number,
  y: number,
  rotation: number,
  scaleX: number,
  scaleY: number,
  skew = 0,
): void {
  const { a, b, c, d, tx, ty } = parent;
  const cos = rotation === 0 ? 1 : Math.cos(rotation);
  const sin = rotation === 0 ? 0 : Math.sin(rotation);
  out.a = (a * cos + c * sin) * scaleX;
  out.b = (b * cos + d * sin) * scaleX;
  const cosY = skew === 0 ? cos : Math.cos(rotation + skew);
  const sinY = skew === 0 ? sin : Math.sin(rotation + skew);
  out.c = (c * cosY - a * sinY) * scaleY;
  out.d = (d * cosY - b * sinY) * scaleY;
  out.tx = a * x + c * y + tx;
  out.ty = b * x + d * y + ty;
}

export function apply({ a, b, c, d, tx, ty }: Readonly<Affine>, x: number, y: number): Vec2 {
  return { x: a * x + c * y + tx, y: b * x + d * y + ty };
}

function isUnturned(matrix: Readonly<Affine>): boolean {
  return matrix.a === 1 && matrix.b === 0 && matrix.c === 0 && matrix.d === 1;
}

/**
 * The angle in the world of something turned by `rotation` inside `parent`. It is measured on the
 * x axis, or on the y axis when the parent is mirrored: a parent flipped with `scale.x = -1` then
 * turns the angle around instead of putting its children upside down.
 */
export function angleToWorld(parent: Readonly<Affine>, rotation: number): number {
  const { a, b, c, d } = parent;
  if (isUnturned(parent)) return rotation;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return a * d - b * c >= 0
    ? Math.atan2(b * cos + d * sin, a * cos + c * sin)
    : Math.atan2(a * sin - c * cos, d * cos - b * sin);
}

/**
 * Finds the position and rotation inside `parent` that give `pose` in the world. Returns false,
 * and leaves `out` alone, when there is none because the parent is scaled to nothing.
 */
export function poseToLocal(
  out: Placement,
  parent: Readonly<Affine>,
  pose: Readonly<Placement>,
): boolean {
  const { a, b, c, d } = parent;
  const determinant = a * d - b * c;
  if (Math.abs(determinant) < 1e-12) return false;
  const x = pose.x - parent.tx;
  const y = pose.y - parent.ty;
  out.x = (d * x - c * y) / determinant;
  out.y = (a * y - b * x) / determinant;
  if (isUnturned(parent)) {
    out.rotation = pose.rotation;
    return true;
  }
  // The inverse of angleToWorld. Only the direction matters, so the size of the determinant drops
  // out and its sign is all that is left.
  const cos = Math.cos(pose.rotation);
  const sin = Math.sin(pose.rotation);
  out.rotation =
    determinant > 0
      ? Math.atan2(a * sin - b * cos, d * cos - c * sin)
      : Math.atan2(-(d * sin + c * cos), -(a * cos + b * sin));
  return true;
}
