/** Shapes for bodies that fit what a node shows. */
import { crossingOf, cutHoles, type Outline } from 'triangle/editor';
import { round, stage } from './stage.ts';
import type { Shape } from './tools.ts';

/** What a shape is made of and what it touches, without its form and place. */
export function settingsOf({ friction, bounce, density, rollingResistance, surfaceSpeed, trigger, oneWay, category, collidesWith }: Shape): Partial<Shape> {
  return JSON.parse(JSON.stringify({ friction, bounce, density, rollingResistance, surfaceSpeed, trigger, oneWay, category, collidesWith })) as Partial<Shape>;
}

const sameSettings = (one: Shape, other: Shape): boolean => JSON.stringify(settingsOf(one)) === JSON.stringify(settingsOf(other));
const isOutline = (kind: string): boolean => kind === 'polygon' || kind === 'chain';

/**
 * Shapes of a kind for a node. Polygons and chains follow the outline of its image or tiles, so there is one
 * for each area. The others are as large as what can be seen.
 */
export function shapesFor(kind: string, id: string): Shape[] {
  const box = stage.boxOf(id);
  const { a, b, c, d } = box?.at ?? { a: 1, b: 0, c: 0, d: 1 };
  // Bodies are not scaled with their node.
  const [scaleX, scaleY] = [Math.hypot(a, b), Math.hypot(c, d)];
  const place = (outline: Outline): Outline => outline.map(([x, y]) => [round(x * scaleX, 3), round(y * scaleY, 3)]);
  const found = stage.view.peek()?.areasOf(id) ?? [];
  if (found.length > 0 && kind === 'polygon') return found.flatMap(({ outline, holes }) => cutHoles(place(outline), holes.map(place))).map((points) => ({ kind, points }));
  if (found.length > 0 && kind === 'chain') return found.flatMap(({ outline, holes }) => [outline, ...holes]).map((points) => ({ kind, points: place(points), loop: true }));

  const { x, y, width: across, height: down } = box?.rect ?? { x: -0.5, y: -0.5, width: 1, height: 1 };
  const corners = found.length > 0 ? found.flatMap(({ outline }) => outline) : [[x, y], [x + across, y + down]] as const;
  const [xs, ys] = [corners.map((corner) => corner[0] * scaleX), corners.map((corner) => corner[1] * scaleY)];
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const [width, height] = [round(right - left, 3), round(bottom - top, 3)];
  const middle = [round((left + right) / 2, 3), round((top + bottom) / 2, 3)] as const;
  const offset = middle[0] === 0 && middle[1] === 0 ? {} : { offset: middle };
  const [w, h] = [round(width / 2, 3), round(height / 2, 3)];
  switch (kind) {
    case 'circle': return [{ kind, radius: Math.min(w, h), ...offset }];
    case 'capsule': return [{ kind, radius: Math.min(w, h), height: Math.max(height, 2 * Math.min(w, h)), ...offset }];
    case 'polygon': return [{ kind, points: [[-w, -h], [w, -h], [w, h], [-w, h]], ...offset }];
    case 'chain': return [{ kind, points: [[-w, h], [w, h]], ...offset }];
    default: return [{ kind: 'box', width, height, ...offset }];
  }
}

/**
 * Puts fitting shapes of a kind in the place of one shape. If they follow an outline, they also take the place
 * of others like them, since those are from an earlier fit or lie inside.
 */
export function refit(shapes: readonly Shape[], index: number, kind: string, id: string): Shape[] {
  const old = shapes[index]!;
  const next = shapesFor(kind, id).map((shape) => ({ ...shape, ...settingsOf(old) }) as Shape);
  return shapes.flatMap((each, at) => (at === index ? next : isOutline(kind) && each.kind === kind && sameSettings(each, old) ? [] : [each]));
}

/** The corners in another order, so that the line around them doesn't cross itself. */
export function untangled(points: Outline): Outline {
  let result = points;
  // Each turn makes the line shorter, so it ends by itself. The limit is for numbers that are too close.
  for (let turn = 0; turn < 1000; turn++) {
    const crossing = crossingOf(result);
    if (crossing === null) break;
    const [one, other] = [Math.min(...crossing), Math.max(...crossing)];
    result = [...result.slice(0, one + 1), ...result.slice(one + 1, other + 1).reverse(), ...result.slice(other + 1)];
  }
  return result;
}
