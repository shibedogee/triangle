import type { Rect } from '../math.ts';
import { NameError } from '../errors.ts';
import type { GraphicsFeature, Renderer, RendererBackend, Texture } from '../render/types.ts';
import { EffectList } from './effects.ts';
import type { Project } from './files/project-file.ts';
import type { Node2D } from './node.ts';
import { api, current } from './running.ts';

/** A drawing layer from the project settings. */
export class LayerState {
  readonly name: string;
  /** Nodes on the layer start at this z, which is a whole number like theirs. */
  readonly z: number;
  /** Hides everything on the layer. */
  visible = true;
  /** `y` draws nodes that are lower on the screen later, for games seen from above. */
  sortBy: 'z' | 'y';
  /** Changes how the whole layer looks. */
  readonly effects = new EffectList();

  constructor(name: string, z: number, sortBy: 'z' | 'y') {
    this.name = name;
    this.z = z;
    this.sortBy = sortBy;
  }
}

/** Draws the game off screen. The game itself does it. */
export interface Photographer {
  screenshot(): Promise<Blob>;
  capture(node: Node2D, area: Rect | undefined): Promise<Texture>;
}

/** How one game is drawn. */
export class GraphicsState {
  readonly layers: ReadonlyMap<string, LayerState>;
  readonly pixelsPerMeter: number;
  readonly #renderer: Renderer;
  readonly photographer: Photographer;
  background: number;

  constructor(project: Project, renderer: Renderer, photographer: Photographer) {
    this.#renderer = renderer;
    this.photographer = photographer;
    this.background = project.display.background;
    this.pixelsPerMeter = project.world.pixelsPerMeter;
    this.layers = new Map(
      [...project.layers].map(([name, { z, sortBy }]) => [name, new LayerState(name, z, sortBy)]),
    );
  }

  get backend(): RendererBackend {
    return this.#renderer.backend;
  }

  supports(feature: GraphicsFeature): boolean {
    return this.#renderer.supports(feature);
  }

  layer(name: string): LayerState {
    return findLayer(this.layers, name);
  }
}

export function findLayer(layers: ReadonlyMap<string, LayerState>, name: string): LayerState {
  const layer = layers.get(name);
  if (layer !== undefined) return layer;
  const known = [...layers.keys()].join(', ') || 'none';
  throw new NameError(`"${name}" is not a layer of the project. Its layers are: ${known}`, 'layer', name, layers.keys());
}

const graphics = (): GraphicsState => current('Graphics').graphics;

/** How the game is drawn. */
export const Graphics = api({
  /** What draws the game in this browser. */
  get backend(): RendererBackend {
    return graphics().backend;
  },
  supports: (feature: GraphicsFeature): boolean => graphics().supports(feature),
  /** The color behind everything. */
  get background(): number {
    return graphics().background;
  },
  set background(color: number) {
    graphics().background = color;
  },
  /** How many pixels of an image make a meter. It is set in the project settings. */
  get pixelsPerMeter(): number {
    return graphics().pixelsPerMeter;
  },
  /** A layer from the project settings. Throws if there is none with this name. */
  layer: (name: string): LayerState => graphics().layer(name),
  /** All layers, the ones at the back first. */
  get layers(): readonly LayerState[] {
    return [...graphics().layers.values()].sort((one, other) => one.z - other.z);
  },
  /** Takes a picture of the game as it is now, as a PNG. */
  screenshot: (): Promise<Blob> => graphics().photographer.screenshot(),
  /** Makes a texture that a camera can draw on: `node.camera.texture = Graphics.createCameraTexture(160, 90)`. */
  createCameraTexture: (width: number, height: number): Texture =>
    current('Graphics').assets.createCameraTexture(width, height),
  /** Draws a node and those below it into a new texture. */
  capture: (node: Node2D, area?: Rect): Promise<Texture> => graphics().photographer.capture(node, area),
});
