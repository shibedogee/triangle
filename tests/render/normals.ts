// Runs in the page. Sprites with normal maps in the light of one lamp.
import {
  createRenderer,
  type CameraView,
  type DrawItem,
  type EffectDraw,
  type GroupDraw,
  type LightItem,
  type Picture,
  type RendererBackend,
  type SpriteDraw,
} from '../../packages/engine/src/render/index.ts';
import { MeshBuilder } from '../../packages/engine/src/runtime/quads.ts';
import { makeCanvas, makeSprite } from './inPage.ts';

/** 16 pixels per meter, with (0, 0) in the middle. */
const WIDTH = 96;
const HEIGHT = 64;
const camera: CameraView = { x: 0, y: 0, width: 6, height: 4, rotation: 0 };

/** Every picture by its name, as RGBA. The lamp has the same brightness everywhere, so that only the normals count. */
export async function drawNormals(backend: RendererBackend): Promise<Record<string, number[]>> {
  const renderer = await createRenderer(makeCanvas(WIDTH, HEIGHT), backend);
  const pixel = (...data: number[]) => renderer.createTexture({ width: 1, height: 1, data: new Uint8Array(data) });
  const white = pixel(255, 255, 255, 255);
  const [left, right, up, ahead] = [pixel(38, 128, 218, 255), pixel(218, 128, 218, 255), pixel(128, 218, 218, 255), pixel(128, 128, 255, 255)];
  // Its left half faces left and its right half right.
  const ridge = renderer.createTexture({ width: 2, height: 1, data: new Uint8Array([38, 128, 218, 255, 218, 128, 218, 255]) });
  const hole = renderer.createTexture({ width: 2, height: 1, data: new Uint8Array([255, 255, 255, 255, 255, 255, 255, 0]) });

  const box = (changes: Partial<SpriteDraw> = {}): SpriteDraw =>
    makeSprite(white, { width: 2, height: 2, anchorX: 0.5, anchorY: 0.5, ...changes });
  /** A square of light around a place, 1 m in front of the picture. */
  const lamp = (tx: number, ty: number, changes: Partial<LightItem> = {}): LightItem =>
    ({ ...box({ tx, ty, width: 12, height: 12, blend: 'add' }), distance: 1 / 6, ...changes }) as LightItem;
  const group = (items: DrawItem[], changes: Partial<GroupDraw> = {}): GroupDraw => ({ group: items, alpha: 1, z: 0, effects: [], mask: null, ...changes });
  const effect = (kind: string, values: object = {}): EffectDraw => ({ kind, enabled: true, ...values });
  const lit = (items: DrawItem[], lights: LightItem[], view: Partial<Picture['views'][number]> = {}): Picture =>
    ({ views: [{ camera, items, light: { ambient: 0x000000, lights }, ...view }], background: 0xffffff });

  const quads = (flip: number): MeshBuilder => {
    const mesh = new MeshBuilder(true, false).begin(white);
    for (const x of [-1, 0]) mesh.quad(flip, 0, 0, 2, flip < 0 ? x + 1 : x, -1, { x: 0, y: 0, width: 1, height: 1 });
    mesh.end();
    return mesh;
  };
  const mesh = (flip: number): DrawItem =>
    ({ mesh: quads(flip), a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0, tint: 0xffffff, alpha: 1, z: 0, normalMap: left });
  const quarter = { a: 0, b: 1, c: -1, d: 0 };
  const lampLeft = [lamp(-2, 0)];

  const pictures: Record<string, Picture> = {
    'no map': lit([box()], lampLeft),
    ahead: lit([box({ normalMap: ahead })], lampLeft),
    left: lit([box({ normalMap: left })], lampLeft),
    right: lit([box({ normalMap: right })], lampLeft),
    up: lit([box({ normalMap: up })], [lamp(0, -2)]),
    'up, lamp below': lit([box({ normalMap: up })], [lamp(0, 2)]),
    'turned a quarter': lit([box({ normalMap: right, ...quarter })], [lamp(0, 2)]),
    'flipped x': lit([box({ normalMap: right, flipX: true })], lampLeft),
    'flipped y': lit([box({ normalMap: up, flipY: true })], [lamp(0, 2)]),
    'turned and flipped': lit([box({ normalMap: up, flipX: true, ...quarter })], [lamp(2, 0)]),
    'turned camera': lit([box({ normalMap: left })], lampLeft, { camera: { ...camera, rotation: Math.PI / 2 } }),
    'far away': lit([box({ normalMap: left, tx: 5000 })], [lamp(4998, 0)], { camera: { ...camera, x: 5000 } }),
    'lamp close to the picture': lit([box({ normalMap: ahead })], [lamp(-2, 0, { distance: 0 })]),
    'lamp without a height': lit([box({ normalMap: right })], [lamp(-2, 0, { distance: undefined })]),
    'an image that is its own map': lit([box({ texture: up, normalMap: up })], [lamp(0, 2)]),
    'two lamps': lit([box({ normalMap: left })], [lamp(-2, 0, { tint: 0x800000 }), lamp(2, 0, { tint: 0x0000ff }), lamp(2, 0, { tint: 0x008000, distance: undefined })]),
    parts: lit([box({ normalMap: ridge, texture: hole })], lampLeft),
    behind: lit([box({ normalMap: right }), box({ z: 1, width: 1 })], lampLeft),
    'behind glass': lit([box({ normalMap: right }), box({ z: 1, width: 1, alpha: 0.5 })], lampLeft),
    'behind light': lit([box({ normalMap: right }), box({ z: 1, width: 1, blend: 'add' })], lampLeft),
    'in front': lit([box({ normalMap: right, z: 1, width: 1 }), box()], lampLeft),
    erased: lit([box({ normalMap: right }), box({ z: 1, width: 1, blend: 'erase' })], lampLeft),
    mesh: lit([mesh(1)], lampLeft),
    'flipped mesh': lit([mesh(-1)], [lamp(2, 0)]),
    group: lit([group([box({ normalMap: right }), box({ width: 1 })], { alpha: 0.5 })], lampLeft),
    'group and turned camera': lit([group([box({ normalMap: left })])], lampLeft, { camera: { ...camera, rotation: Math.PI / 2 } }),
    mask: lit([box({ normalMap: right }), group([box({ width: 4 })], { mask: [box({ width: 1 })], z: 1 })], lampLeft),
    outline: lit([group([box({ normalMap: right })], { effects: [effect('outline', { color: 0xffffff, width: 0.25 })] })], lampLeft),
    pixelate: lit([group([box({ normalMap: right })], { effects: [effect('pixelate', { amount: 1 })] })], lampLeft),
    'view with an effect': lit([box({ normalMap: left })], lampLeft, { effects: [effect('vignette', { amount: 0 })] }),
  };
  const result: Record<string, number[]> = {};
  for (const [name, picture] of Object.entries(pictures)) result[name] = Array.from((await renderer.capture(picture)).data);

  // One picture that changes between frames, as in a game. PixiJS keeps what stays the same.
  const changing = [
    lit([box({ normalMap: right })], lampLeft),
    lit([box({ normalMap: left })], lampLeft),
    lit([box({ normalMap: left })], [lamp(-2, 0, { distance: 0 })]),
    lit([box()], lampLeft),
    lit([box({ normalMap: left })], lampLeft),
  ];
  for (const [index, picture] of changing.entries()) result[`change ${index}`] = Array.from((await renderer.capture(picture)).data);

  // More images than the GPU takes at a time, each with a normal map of its own.
  const many = Array.from({ length: 40 }, (_, i) =>
    box({ texture: pixel(255, 255, 255, 255), normalMap: i % 2 ? pixel(38, 128, 218, 255) : pixel(218, 128, 218, 255), width: 0.125, height: 4, tx: -2.4375 + i * 0.125 }));
  result['many maps'] = Array.from((await renderer.capture(lit(many, [lamp(-100, 0, { width: 400, height: 400, distance: 0 })]))).data);
  // A map that is gone does no harm.
  left.destroy();
  result['destroyed map'] = Array.from((await renderer.capture(lit([box({ normalMap: left })], lampLeft))).data);
  renderer.render(lit([box({ normalMap: right })], lampLeft));
  renderer.destroy();
  return result;
}
