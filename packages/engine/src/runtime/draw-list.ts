import type { SpriteDraw } from '../render/types.ts';
import { type Affine, IDENTITY } from './affine.ts';
import type { NodeState } from './node-state.ts';
import type { Sprite } from './sprite.ts';
import { placeDrawn } from './transform.ts';

type SpriteRecord = { -readonly [K in keyof SpriteDraw]: SpriteDraw[K] };

function createRecord({ texture }: Sprite): SpriteRecord {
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
    z: 0,
  };
}

function fillRecord(record: SpriteRecord, sprite: Sprite, drawn: Affine, z: number): void {
  record.texture = sprite.texture;
  record.frame = sprite.frame;
  record.a = drawn.a;
  record.b = drawn.b;
  record.c = drawn.c;
  record.d = drawn.d;
  record.tx = drawn.tx;
  record.ty = drawn.ty;
  record.width = sprite.width;
  record.height = sprite.height;
  record.anchorX = sprite.anchor.x;
  record.anchorY = sprite.anchor.y;
  record.flipX = sprite.flipX;
  record.flipY = sprite.flipY;
  record.tint = sprite.tint;
  record.alpha = sprite.alpha;
  record.z = z;
}

/** The sprites of a scene, as the renderer takes them. Makes no garbage from frame to frame. */
export class DrawList {
  readonly #records: SpriteRecord[] = [];
  readonly #sprites: SpriteDraw[] = [];

  /** The result of the last `collect`. It is one list that changes. */
  get sprites(): readonly SpriteDraw[] {
    return this.#sprites;
  }

  /** Lists all visible sprites, each node before those below it. `alpha` is as in `placeDrawn`. */
  collect(root: NodeState, alpha: number): void {
    this.#sprites.length = 0;
    this.#visit(root, IDENTITY, 0, alpha);
    // Records of sprites that are gone would keep their textures alive.
    if (this.#records.length > 2 * this.#sprites.length + 64) {
      this.#records.length = this.#sprites.length;
    }
  }

  #visit(state: NodeState, parent: Readonly<Affine>, parentZ: number, alpha: number): void {
    if (!state.visible) return;
    const drawn = placeDrawn(state, parent, alpha);
    const z = (state.layerZ ?? parentZ) + state.z;
    if (state.sprite !== null) this.#add(state.sprite, drawn, z);
    for (const child of state.children) this.#visit(child, drawn, z, alpha);
  }

  #add(sprite: Sprite, drawn: Affine, z: number): void {
    const index = this.#sprites.length;
    const record = (this.#records[index] ??= createRecord(sprite));
    fillRecord(record, sprite, drawn, z);
    this.#sprites.push(record);
  }
}
