import type { Vec2 } from '../math.ts';
import { shapeOutline } from '../physics/shapes.ts';
import type { ShapeDef } from '../physics/types.ts';
import type { NodeState } from './node-state.ts';

/** What the shapes of a running body and those in a file have in common. */
export interface Solid extends Pick<ShapeDef, 'kind' | 'trigger' | 'oneWay' | 'category'> {
  readonly outline: readonly Readonly<Vec2>[];
}

/** The shapes of a node's body, without those that its tiles make. */
export function shapesOf({ body, bodyDef, tilemap }: NodeState): readonly Solid[] {
  if (body !== null) return tilemap === null ? body.shapes : body.shapes.filter((shape) => !tilemap.owns(shape));
  // While a scene is edited there are only the descriptions of bodies.
  return bodyDef?.shapes.map((def) => ({ ...def, outline: shapeOutline(def) })) ?? [];
}
