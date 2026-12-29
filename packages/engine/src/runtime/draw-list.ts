import type { BlendMode, DrawItem, GroupDraw, Mesh, MeshDraw, ParticleField, ParticlesDraw, SpriteDraw, Texture } from '../render/types.ts';
import { type Affine, copyAffine, createAffine, IDENTITY } from './affine.ts';
import type { LayerState } from './graphics.ts';
import { stateOf } from './node.ts';
import type { NodeState } from './node-state.ts';
import { snapCorner, snapPlace } from './pixel-grid.ts';
import type { Sprite } from './sprite.ts';
import { drawnMatrix, placeDrawn } from './transform.ts';

type Writable<T> = { -readonly [K in keyof T]: T[K] };
type Item = Writable<SpriteDraw> | Writable<MeshDraw> | ParticlesDraw | GroupDraw;

/** What one camera needs to know to choose and place what it shows. */
export interface Eye {
  /** The middle of the picture, in meters. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Pixels of the canvas per meter. */
  readonly sharpness: number;
  /** The layers that it shows, or null for all. */
  readonly layers: ReadonlySet<LayerState> | null;
  /** Layers that it leaves out. Default none. */
  readonly hidden?: ReadonlySet<LayerState>;
  /** How far apart the lines are that everything is drawn on, for pixel art. Default 0, which is none. */
  readonly grid?: number;
}

function createSprite({ texture }: Sprite): Writable<SpriteDraw> {
  return {
    texture,
    frame: null,
    a: 1,
    b: 0,
    c: 0,
    d: 1,
    tx: 0,
    ty: 0,
    width: 0,
    height: 0,
    anchorX: 0,
    anchorY: 0,
    flipX: false,
    flipY: false,
    tint: 0,
    alpha: 1,
    blend: 'normal',
    z: 0,
    normalMap: null,
  };
}

/** What a scene shows, as the renderer takes it. Makes little garbage from frame to frame. */
export class DrawList {
  readonly #sprites: Writable<SpriteDraw>[] = [];
  readonly #meshes: Writable<MeshDraw>[] = [];
  #spriteCount = 0;
  #meshCount = 0;
  /** The list that is being filled: the one of the scene, or of a group in it. */
  #items: DrawItem[] = [];
  readonly #scene: DrawItem[] = [];
  /** For each item of the scene, where it is sorted within its z, and its layer. */
  readonly #heights: number[] = [];
  readonly #layers: (LayerState | null)[] = [];
  #sortsByHeight = false;
  #layer: LayerState | null = null;
  #height = 0;
  #alpha = 1;
  /** The camera that it is made for. */
  eye: Eye = { x: 0, y: 0, width: 0, height: 0, sharpness: 1, layers: null };

  /** See `Eye.grid`. */
  get grid(): number {
    return this.eye.grid ?? 0;
  }

  /** The result of the last `collect`. It is one list that changes. */
  get items(): readonly DrawItem[] {
    return this.#scene;
  }

  /**
   * Lists everything visible, each node before those below it. `alpha` is as in `placeDrawn`.
   */
  collect(root: NodeState, alpha: number, eye: Eye): void {
    this.begin(eye);
    this.#alpha = alpha;
    const parent = root.parent === null ? IDENTITY : root.parent.drawn;
    this.#visit(root, parent, 0, null, true);
    if (this.#sortsByHeight) this.#sortByHeight();
    this.#wrapLayers();
    this.trim();
  }

  /** Starts an empty list, for whoever adds to it. */
  begin(eye: Eye): this {
    this.eye = eye;
    this.#spriteCount = 0;
    this.#meshCount = 0;
    this.#scene.length = 0;
    this.#heights.length = 0;
    this.#layers.length = 0;
    this.#sortsByHeight = false;
    this.#items = this.#scene;
    this.#layer = null;
    return this;
  }

  /** Drops what an earlier picture needed and this one doesn't. */
  trim(): void {
    // Records of what is gone would keep textures alive.
    if (this.#sprites.length > 2 * this.#spriteCount + 64) this.#sprites.length = this.#spriteCount;
    if (this.#meshes.length > 2 * this.#meshCount + 64) this.#meshes.length = this.#meshCount;
  }

  /** `shown` is false on a layer that is hidden from the start. */
  #visit(state: NodeState, parent: Readonly<Affine>, parentZ: number, parentLayer: LayerState | null, isRoot = false): void {
    // The user interface draws its own nodes.
    if (!state.visible || state.opacity <= 0 || (state.ui !== null && !isRoot)) return;
    const layer = state.layer ?? parentLayer;
    const drawn = placeDrawn(state, parent, this.#alpha);
    const z = (state.layer?.z ?? parentZ) + state.z;
    const show = (): void => {
      // Before those below it get their places, so that they keep their distance from it.
      snapPlace(drawn, this.grid);
      this.#show(state, drawn, z, layer);
    };
    if (state.parallax === null) show();
    else state.parallax.place(this.eye, drawn, state, show);
  }

  #show(state: NodeState, drawn: Affine, z: number, layer: LayerState | null): void {
    const effects = state.effects?.active ?? [];
    const mask = state.mask?.alive ? state.mask : null;
    const isWhole = state.opacity >= 1 && effects.length === 0 && mask === null;
    if (isWhole && !state.drawsAsOne) {
      this.#fill(state, drawn, z, layer);
      return;
    }
    const outer = this.#items;
    const group: DrawItem[] = [];
    this.#items = group;
    this.#fill(state, drawn, z, layer);
    this.#items = outer;
    if (group.length === 0) return;
    this.#layer = layer;
    this.#height = drawn.ty;
    if (isWhole) {
      // With the same z they stay next to each other, whatever else there is.
      for (const item of group.sort((one, other) => one.z - other.z)) {
        (item as Writable<SpriteDraw>).z = z;
        this.#push(item);
      }
      return;
    }
    const [only] = group;
    if (group.length === 1 && effects.length === 0 && mask === null && only !== undefined && !('group' in only)) {
      (only as Writable<SpriteDraw>).alpha *= state.opacity;
      this.#push(only);
      return;
    }
    this.#push({ group, alpha: state.opacity, z, effects, mask: mask && this.#picture(stateOf(mask)) });
  }

  #fill(state: NodeState, drawn: Affine, z: number, layer: LayerState | null): void {
    const { layers, hidden } = this.eye;
    const shown = layer === null ? layers === null : layer.visible && (layers === null || layers.has(layer)) && !hidden?.has(layer);
    if (shown) {
      for (const visual of state.visuals) {
        this.#layer = layer;
        this.#height = drawn.ty;
        visual.draw(this, drawn, z, state);
      }
    }
    for (const child of state.children) this.#visit(child, drawn, z, layer);
  }

  /** What a node shows by itself, for a mask. A hidden node still masks. */
  #picture(state: NodeState): readonly DrawItem[] {
    const outer = this.#items;
    const items: DrawItem[] = [];
    this.#items = items;
    const drawn = createAffine();
    copyAffine(drawn, drawnMatrix(state, this.#alpha, this.grid));
    for (const visual of state.visuals) visual.draw(this, drawn, 0, state);
    this.#items = outer;
    return items;
  }

  sprite(sprite: Sprite, at: Readonly<Affine>, z: number): void {
    const record = (this.#sprites[this.#spriteCount++] ??= createSprite(sprite));
    record.texture = sprite.texture;
    record.frame = sprite.frame;
    place(record, this.grid > 0 ? snapCorner(at, sprite.bounds, this.grid) : at);
    record.width = sprite.width;
    record.height = sprite.height;
    record.anchorX = sprite.anchor.x;
    record.anchorY = sprite.anchor.y;
    record.flipX = sprite.flipX;
    record.flipY = sprite.flipY;
    record.tint = sprite.tint;
    record.alpha = sprite.alpha;
    record.blend = sprite.blend;
    record.z = z;
    record.normalMap = sprite.normalMap;
    this.#push(record);
  }

  mesh(
    mesh: Mesh,
    at: Readonly<Affine>,
    z: number,
    tint = 0xffffff,
    alpha = 1,
    blend: BlendMode = 'normal',
    normalMap: Texture | null = null,
  ): void {
    if (mesh.indexCount === 0) return;
    const record = (this.#meshes[this.#meshCount++] ??= { mesh, a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0, tint, alpha, blend, z, normalMap });
    record.mesh = mesh;
    place(record, at);
    record.tint = tint;
    record.alpha = alpha;
    record.blend = blend;
    record.z = z;
    record.normalMap = normalMap;
    this.#push(record);
  }

  /** Particles that the GPU moves. */
  particles(field: ParticleField, { a, b, c, d, tx, ty }: Readonly<Affine>, z: number, blend: BlendMode): void {
    this.#push({ field, a, b, c, d, tx, ty, tint: 0xffffff, alpha: 1, blend, z, grid: this.grid });
  }

  #push(item: DrawItem): void {
    this.#items.push(item);
    if (this.#items !== this.#scene) return;
    const sorted = this.#layer?.sortBy === 'y';
    this.#sortsByHeight ||= sorted;
    this.#heights.push(sorted ? this.#height : -Infinity);
    this.#layers.push(this.#layer);
  }

  /** Stable, and the renderer sorts by z after this, also stable. */
  #sortByHeight(): void {
    const order = this.#scene.map((_, index) => index).sort((one, other) => {
      const a = this.#heights[one]!;
      const b = this.#heights[other]!;
      return a < b ? -1 : a > b ? 1 : one - other;
    });
    const items = order.map((index) => this.#scene[index]!);
    const layers = order.map((index) => this.#layers[index]!);
    items.forEach((item, index) => {
      this.#scene[index] = item;
      this.#layers[index] = layers[index]!;
    });
  }

  /** Makes one picture of each layer that has effects. */
  #wrapLayers(): void {
    for (const layer of new Set(this.#layers)) {
      const effects = layer?.effects.active ?? [];
      if (layer === null || effects.length === 0) continue;
      const group = this.#scene.filter((_, index) => this.#layers[index] === layer);
      const rest = this.#scene.filter((_, index) => this.#layers[index] !== layer);
      const others = this.#layers.filter((other) => other !== layer);
      this.#scene.length = 0;
      this.#scene.push(...rest, { group, alpha: 1, z: layer.z, effects, mask: null } satisfies Item);
      this.#layers.length = 0;
      this.#layers.push(...others, null);
    }
  }
}

function place(record: Writable<SpriteDraw> | Writable<MeshDraw>, at: Readonly<Affine>): void {
  record.a = at.a;
  record.b = at.b;
  record.c = at.c;
  record.d = at.d;
  record.tx = at.tx;
  record.ty = at.ty;
}
