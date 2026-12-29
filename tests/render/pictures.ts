// Runs in the page. Pictures with everything that is more than sprites.
import {
  createRenderer,
  type DrawItem,
  type EffectDraw,
  type GroupDraw,
  type Picture,
  type RendererBackend,
  type SpriteDraw,
} from '../../packages/engine/src/render/index.ts';
import { MeshBuilder, packColor } from '../../packages/engine/src/runtime/quads.ts';
import { readShader } from '../../packages/engine/src/runtime/files/shader-file.ts';
import { makeCanvas, makeSprite } from './inPage.ts';
import shaderText from './half.wgsl?raw';
import shaderGlsl from './half.wgsl.glsl?raw';
import handGlsl from './hand.glsl?raw';
import handWgsl from './hand.glsl.wgsl?raw';
import { readGlsl } from '../../packages/engine/src/runtime/files/glsl-file.ts';

const WIDTH = 96;
const HEIGHT = 64;
/** 16 pixels per meter, with (0, 0) in the middle. */
const camera = { x: 0, y: 0, width: 6, height: 4, rotation: 0 };

/** Every picture by its name, as RGBA. */
export async function drawPictures(backend: RendererBackend): Promise<Record<string, number[]>> {
  const renderer = await createRenderer(makeCanvas(WIDTH, HEIGHT), backend);
  const white = renderer.createTexture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) });
  const ramp = renderer.createTexture(
    { width: 32, height: 1, data: new Uint8Array(128).map((_, i) => (i % 4 === 3 ? 255 : (i >> 2) * 8)) },
    { filter: 'linear' },
  );
  const box = (changes: Partial<SpriteDraw> = {}): SpriteDraw =>
    makeSprite(white, { width: 2, height: 2, anchorX: 0.5, anchorY: 0.5, tint: 0xff0000, ...changes });
  const group = (items: DrawItem[], changes: Partial<GroupDraw> = {}): GroupDraw => ({
    group: items,
    alpha: 1,
    z: 0,
    effects: [],
    mask: null,
    ...changes,
  });
  const effect = (kind: string, values: object = {}): EffectDraw => ({ kind, enabled: true, ...values });
  const withEffect = (kind: string, values: object = {}): Picture => ({
    views: [{ camera, items: [group([box()], { effects: [effect(kind, values)] })] }],
    background: 0x0000ff,
    time: 1,
  });
  const onView = (kind: string, values: object = {}): Picture => ({
    views: [
      {
        camera,
        items: [box({ width: 5, height: 1, texture: ramp, tint: 0xffffff }), box({ tx: 1 })],
        effects: [effect(kind, values)],
      },
    ],
    background: 0x204060,
    time: 1,
  });

  const triangle = new MeshBuilder(false, true).begin(null);
  const colors = [0xff0000, 0x00ff00, 0x0000ff].map((color) => packColor(color, 1));
  triangle.reserve(3, 3);
  triangle.vertex(-2, 1.5, 0, 0, colors[0]!);
  triangle.vertex(2, 1.5, 0, 0, colors[1]!);
  triangle.vertex(0, -1.5, 0, 0, colors[2]!);
  triangle.triangle(0, 1, 2);
  triangle.end();
  const quads = new MeshBuilder(true, true).begin(ramp);
  for (let i = 0; i < 9; i++) {
    quads.quad(0.5, 0.1, -0.1, 0.5, -2.5 + i * 0.55, -0.3, { x: i * 3, y: 0, width: 3, height: 1 }, packColor(0xffff00, 0.2 + i * 0.09));
  }
  quads.end();
  const place = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0, tint: 0xffffff, alpha: 1, z: 0 };

  const source = readShader('half.wgsl', shaderText, shaderGlsl);
  const pictures: Record<string, Picture> = {
    mesh: { views: [{ camera, items: [{ ...place, mesh: triangle }] }], background: 0x202020 },
    quads: { views: [{ camera: { ...camera, rotation: 0.3 }, items: [{ ...place, mesh: quads }] }], background: 0x202020 },
    blends: {
      views: [
        {
          camera,
          items: (['add', 'multiply', 'screen', 'erase', 'normal'] as const).map((blend, i) =>
            box({ tx: i - 1.5, ty: i % 2 ? 0.5 : -0.5, blend, tint: i === 0 ? 0xff0000 : 0x80c040 + i, alpha: i < 2 ? 1 : 0.6, z: i }),
          ),
        },
      ],
      background: 0x0000ff,
    },
    opacity: { views: [{ camera, items: [group([box(), box({ tx: 0.5 })], { alpha: 0.5 })] }], background: 0x0000ff },
    mask: { views: [{ camera, items: [group([box()], { mask: [box({ width: 1, height: 1 })] })] }], background: 0x0000ff },
    overlay: {
      views: [{ camera, items: [box({ width: 5, texture: ramp, tint: 0xffffff }), box({ blend: 'overlay', z: 1 }), box({ tx: 2, z: 2, tint: 0x00ff00, width: 1 })] }],
      background: 0x405060,
    },
    light: {
      views: [{ camera, items: [box()], light: { ambient: 0x333333, lights: [box({ tint: 0xffffff, blend: 'add', width: 2.5 })] } }],
      background: 0x0000ff,
    },
    views: {
      views: [
        { camera: { ...camera, width: 3 }, items: [box()], viewport: { x: 0, y: 0, width: 0.5, height: 1 } },
        {
          camera: { ...camera, width: 3 },
          items: [box()],
          viewport: { x: 0.5, y: 0, width: 0.5, height: 1 },
          effects: [effect('vignette', { amount: 0.5 })],
        },
      ],
      background: 0x0000ff,
    },
    cover: { views: [{ camera, items: [box()], cover: { color: 0x000000, alpha: 0.5 } }], background: 0x0000ff },
    transparent: { views: [{ camera, items: [box({ alpha: 0.5 })] }], background: 0x0000ff },
    'project shader': {
      views: [
        {
          camera,
          items: [
            group([box()], {
              effects: [{ kind: 'shader', enabled: true, source, values: new Map<string, number | typeof ramp>([['strength', 0.5], ['ramp', ramp]]) }],
            }),
          ],
        },
      ],
      background: 0x0000ff,
    },
    'project shader in GLSL': {
      views: [{
        camera,
        items: [group([box({ texture: ramp, tint: 0xffc080 })], { effects: [{ kind: 'shader', enabled: true, source: readGlsl('hand.glsl', handGlsl, handWgsl), values: new Map<string, number | readonly number[] | typeof ramp>([['strength', 0.75], ['tint', [0.2, 0.9, 0.4]], ['ramp', ramp]]) }] })],
      }],
      background: 0x0000ff,
    },
    blur: withEffect('blur', { radius: 0.4 }),
    glow: withEffect('glow', { color: 0xffff00, radius: 0.5, strength: 1 }),
    outline: withEffect('outline', { color: 0xffffff, width: 0.2 }),
    dropShadow: withEffect('dropShadow', { color: 0x000000, x: 0.25, y: 0.25, alpha: 0.5 }),
    color: withEffect('color', { brightness: 0.8, contrast: 1.2, saturation: 0.7, hue: 1 }),
    flash: withEffect('flash', { color: 0xffffff, amount: 1 }),
    dissolve: withEffect('dissolve', { amount: 0.5, edgeColor: 0xffff00 }),
    wave: withEffect('wave', { amount: 1 }),
    sway: withEffect('sway', { amount: 1 }),
    bloom: onView('bloom', { threshold: 0.6, strength: 1 }),
    pixelate: onView('pixelate', { amount: 0.4 }),
    vignette: onView('vignette', { amount: 1 }),
    scanlines: onView('scanlines', { amount: 0.5 }),
    chromaticAberration: onView('chromaticAberration', { amount: 1 }),
    curtain: { views: [{ camera, items: [] }], background: 0x0000ff, effects: [effect('curtain', { color: 0x00ff00, amount: 0.5, mask: ramp })] },
  };
  const result: Record<string, number[]> = {};
  for (const [name, picture] of Object.entries(pictures)) {
    const { data } = await renderer.capture(picture, { transparent: name === 'transparent' });
    result[name] = Array.from(data);
  }
  // Everything once more, on the canvas, in a few sizes.
  for (let round = 0; round < 3; round++) {
    renderer.resize(WIDTH + round * 40, HEIGHT + round * 30);
    for (const picture of Object.values(pictures)) renderer.render(picture);
  }
  renderer.destroy();
  return result;
}
