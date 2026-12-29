/** What a draw order can be, and which of two nodes is drawn later. The draw list makes the order, and clicks and the editor need the same. */
import type { LayerState } from './graphics.ts';
import type { NodeState } from './node-state.ts';

/** The lowest and the highest draw order that a node or a layer can have, as in 16 bits. The sum with those above it can be more. */
export const DRAW_ORDERS = { min: -32_768, max: 32_767 } as const;

/** What becomes of any number as the `z` of a node or a layer: a whole one, up to the limits. What is no number is 0. */
export function asDrawOrder(z: number): number {
  // Also makes 0 out of -0.
  return Math.min(Math.max(Math.round(z), DRAW_ORDERS.min), DRAW_ORDERS.max) || 0;
}

/** The place of a node, or of a group that it is in, among the others around it. */
interface Rung {
  readonly z: number;
  /** For layers that sort by height. */
  readonly height: number;
  /** The node that holds the group together, or null for the node itself. */
  readonly group: NodeState | null;
}

export interface DrawPlace {
  readonly layer: LayerState | null;
  /** The outermost group first, and the node itself last. */
  readonly rungs: readonly Rung[];
}

/** Whether nothing else can be drawn between this node and those below it. */
function isTogether({ drawsAsOne, opacity, effects, mask }: NodeState): boolean {
  return drawsAsOne || opacity < 1 || (mask?.alive ?? false) || (effects !== null && effects.active.length > 0);
}

export function drawPlaceOf(state: NodeState): DrawPlace {
  const path: NodeState[] = [];
  for (let each: NodeState | null = state; each !== null; each = each.parent) path.push(each);
  const rungs: Rung[] = [];
  let layer: LayerState | null = null;
  let z = 0;
  const add = ({ drawn }: NodeState, group: NodeState | null): void => {
    // Inside of a group only the z counts.
    const height = rungs.length === 0 && layer?.sortBy === 'y' ? drawn.ty : -Infinity;
    rungs.push({ z, height, group });
  };
  for (const each of path.reverse()) {
    layer = each.layer ?? layer;
    z = (each.layer?.z ?? z) + each.z;
    if (isTogether(each)) add(each, each);
  }
  add(state, null);
  return { layer, rungs };
}

/** Whether a node is drawn after another one that comes before it in the tree. */
export function isInFront({ rungs }: DrawPlace, before: DrawPlace): boolean {
  for (const [index, { z, height, group }] of rungs.entries()) {
    const other = before.rungs[index]!;
    if (z !== other.z) return z > other.z;
    if (height !== other.height) return height > other.height;
    if (group === null || group !== other.group) return true;
  }
  return true;
}
