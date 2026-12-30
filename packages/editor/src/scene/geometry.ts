/** Points and lines on the screen. */
import type { Point } from './stage.ts';

export const distance = (one: Point, other: Point): number => Math.hypot(one.x - other.x, one.y - other.y);

/** Whether a line that ends where it begins goes around a point. */
export function isInside({ x, y }: Point, corners: readonly Point[]): boolean {
  let inside = false;
  corners.forEach((to, index) => {
    const from = corners.at(index - 1)!;
    if (from.y > y !== to.y > y && x < from.x + ((to.x - from.x) * (y - from.y)) / (to.y - from.y)) inside = !inside;
  });
  return inside;
}

/** Where on the way between two points another one is nearest, from 0 to 1. */
export const alongLine = ({ x, y }: Point, from: Point, to: Point): number =>
  Math.min(Math.max(((x - from.x) * (to.x - from.x) + (y - from.y) * (to.y - from.y)) / (distance(from, to) ** 2 || 1), 0), 1);

/** How far a point is from the line between two others. */
export function awayFrom(point: Point, from: Point, to: Point): number {
  const along = alongLine(point, from, to);
  return distance(point, { x: from.x + (to.x - from.x) * along, y: from.y + (to.y - from.y) * along });
}

/** Whether a point is in a closed shape, or on a line. */
export const isOn = (point: Point, corners: readonly Point[], closed: boolean, near = 6): boolean =>
  (closed && isInside(point, corners)) || corners.some((to, index) => (index > 0 || closed) && awayFrom(point, corners.at(index - 1)!, to) < near);
