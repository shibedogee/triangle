import type { Rect } from '../math.ts';
import type { Affine } from './affine.ts';
import type { NodeState } from './node-state.ts';
import { worldMatrix } from './transform.ts';

/** The upright rectangle around one that is turned and scaled. */
export function placeRect(rect: Rect, at: Readonly<Affine>): Rect {
  const width = Math.abs(at.a) * rect.width + Math.abs(at.c) * rect.height;
  const height = Math.abs(at.b) * rect.width + Math.abs(at.d) * rect.height;
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  return {
    x: at.a * x + at.c * y + at.tx - width / 2,
    y: at.b * x + at.d * y + at.ty - height / 2,
    width,
    height,
  };
}

export function unite(one: Rect | null, other: Rect | null): Rect | null {
  if (one === null) return other;
  if (other === null) return one;
  const x = Math.min(one.x, other.x);
  const y = Math.min(one.y, other.y);
  return {
    x,
    y,
    width: Math.max(one.x + one.width, other.x + other.width) - x,
    height: Math.max(one.y + one.height, other.y + other.height) - y,
  };
}

/** Around what a node itself shows, in meters from the node. */
export function pictureOf(state: NodeState): Rect | null {
  let bounds: Rect | null = null;
  for (const visual of state.visuals) bounds = unite(bounds, visual.bounds ?? null);
  return bounds;
}

/** Around the pictures and bodies of a node, and of those below it too if `deep`, in the world. */
export function worldBounds(state: NodeState, deep: boolean): Rect | null {
  const picture = pictureOf(state);
  let bounds = picture && placeRect(picture, worldMatrix(state));
  if (state.body?.alive) bounds = unite(bounds, state.body.bounds);
  if (deep) for (const child of state.children) bounds = unite(bounds, worldBounds(child, true));
  return bounds;
}
