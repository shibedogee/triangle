import type { Texture, View } from '../render/types.ts';
import { type Camera, gridOf } from './camera.ts';
import type { DrawList } from './draw-list.ts';
import type { LayerState } from './graphics.ts';
import { collectLight, type LightingState } from './lighting.ts';
import type { NodeState } from './node-state.ts';
import type { NodeContext } from './parts.ts';

/** What there is to see. */
export interface Surroundings {
  readonly root: NodeState;
  readonly lighting: LightingState;
  /** The nodes that make light or shadows. */
  readonly lit: readonly NodeState[];
  readonly softDot: () => Texture;
  readonly context: Pick<NodeContext, 'layers' | 'project'>;
}

/**
 * What a camera sees. `alpha` is as in `placeDrawn`, and `density` is how many pixels of what it is drawn on make
 * one of the game.
 */
export function viewOf(
  camera: Camera,
  list: DrawList,
  { root, lighting, lit, softDot, context }: Surroundings,
  alpha: number,
  density: number,
): View {
  const { x, y, width, height } = camera.lookAt;
  const shown = camera.layers?.map((name) => context.layers.get(name)).filter((layer) => layer !== undefined);
  list.collect(root, alpha, {
    ...{ x, y, width, height },
    sharpness: camera.pixelsPerMeter * density,
    layers: shown === undefined ? null : new Set<LayerState>(shown),
    grid: gridOf(context),
  });
  return {
    camera: camera.lookAt,
    items: list.items,
    light: collectLight(lighting, lit, list, softDot),
    viewport: camera.texture === null ? camera.viewport : null,
    effects: camera.effects.active,
    cover: camera.cover,
  };
}
