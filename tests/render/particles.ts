// Runs in the page. Draws the same particles as meshes and as fields that the GPU moves.
import {
  createRenderer,
  type CameraView,
  type DrawItem,
  type EffectDraw,
  type GroupDraw,
  type LightItem,
  type RendererBackend,
  type SpriteDraw,
  type View,
} from '../../packages/engine/src/render/index.ts';
import { IDENTITY } from '../../packages/engine/src/runtime/affine.ts';
import { DrawList } from '../../packages/engine/src/runtime/draw-list.ts';
import { FieldParticles } from '../../packages/engine/src/runtime/particle-field.ts';
import { QuadParticles } from '../../packages/engine/src/runtime/particle-quads.ts';
import type { ParticleLook, ParticleStore } from '../../packages/engine/src/runtime/particle-store.ts';
import { makeCanvas, makeSprite } from './inPage.ts';

/** 16 pixels per meter, with (0, 0) in the middle. */
const WIDTH = 192;
const HEIGHT = 128;
const camera: CameraView = { x: 0, y: 0, width: 12, height: 8, rotation: 0 };

export interface Compared {
  /** RGBA. */
  readonly mesh: number[];
  readonly field: number[];
  readonly drawCalls: number;
}

/** The same numbers each time. */
function makeRandom(): () => number {
  let seed = 12345;
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

export async function drawParticles(backend: RendererBackend): Promise<Record<string, Compared>> {
  const renderer = await createRenderer(makeCanvas(WIDTH, HEIGHT), backend);
  const white = renderer.createTexture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) });
  const toLeft = renderer.createTexture({ width: 1, height: 1, data: new Uint8Array([38, 128, 218, 255]) });
  /** Another color in each corner, and wider than high. */
  const flag = renderer.createTexture({ width: 4, height: 2, data: new Uint8Array([[255, 0, 0, 255], [255, 255, 255, 255], [255, 255, 255, 255], [0, 255, 0, 255], [0, 0, 255, 255], [255, 255, 255, 128], [255, 255, 255, 128], [255, 255, 0, 255]].flat()) });
  const soft = renderer.createTexture({
    width: 32, height: 32,
    data: Uint8Array.from({ length: 32 * 32 * 4 }, (_, i) => {
      if (i % 4 < 3) return 255;
      const pixel = (i - 3) / 4;
      return 255 * Math.max(1 - Math.hypot((pixel % 32) - 15.5, Math.floor(pixel / 32) - 15.5) / 16, 0);
    }),
  }, { filter: 'linear' });

  const plain: ParticleLook = { size: 1, color: 0xffffff, alpha: 1, blend: 'normal', acceleration: { x: 0, y: 0 } };
  /** Adds particles from the middle, some in each of the steps, and lets time pass. */
  const fly = (store: ParticleStore, { count = 60, steps = 30, dt = 1 / 30, spin = 3, life = [0.5, 1.5], each = () => {} }: Flight): void => {
    const random = makeRandom();
    for (let step = 0; step < steps; step++) {
      store.move(dt);
      for (let i = 0; i < count / steps; i++) {
        const angle = random() * 2 * Math.PI;
        const speed = 1 + 4 * random();
        store.add(random(), random(), Math.cos(angle) * speed, Math.sin(angle) * speed, spin && random() * 6, spin && (random() - 0.5) * spin, life[0]! + (life[1]! - life[0]!) * random(), Math.floor(random() * 2), random() * dt);
      }
      each(step);
    }
  };
  interface Flight {
    readonly count?: number;
    readonly steps?: number;
    readonly dt?: number;
    readonly spin?: number;
    readonly life?: readonly number[];
    readonly each?: (step: number) => void;
  }
  type Show = (items: readonly DrawItem[]) => Partial<View>;
  const box = (changes: Partial<SpriteDraw>): SpriteDraw => makeSprite(white, { width: 6, height: 4, anchorX: 0.5, anchorY: 0.5, ...changes });
  const group = (items: readonly DrawItem[], changes: Partial<GroupDraw>): GroupDraw => ({ group: items, alpha: 1, z: 0, effects: [], mask: null, ...changes });

  const result: Record<string, Compared> = {};
  const compare = async (name: string, look: Partial<ParticleLook>, flight: Flight = {}, show: Show = (items) => ({ items }), at = IDENTITY, grid = 0): Promise<void> => {
    const pictures = [];
    let drawCalls = 0;
    for (const make of [
      (each: ParticleLook) => new QuadParticles([flag, soft], each),
      (each: ParticleLook) => new FieldParticles([flag, soft], 100, each),
    ]) {
      const own = { ...plain, acceleration: { x: 0, y: 0 }, ...look };
      const store = make(own);
      const list = new DrawList();
      const picture = () => {
        store.draw(list.begin({ x: 0, y: 0, width: 12, height: 8, sharpness: 16, layers: null, grid }), at, 0);
        return { views: [{ camera, items: list.items, ...show(list.items) }], background: 0x203040 };
      };
      // Drawn along the way too, so that only new ones are written each time.
      fly(store, { ...flight, each: (step) => {
        if (name === 'a change of wind' && step === 10) own.acceleration = { x: 8, y: -2 };
        if (step % 3 === 0) renderer.render(picture());
      } });
      pictures.push(Array.from((await renderer.capture(picture())).data));
      drawCalls = renderer.stats.drawCalls;
    }
    result[name] = { mesh: pictures[0]!, field: pictures[1]!, drawCalls };
  };

  const looks: Partial<ParticleLook> = { size: [0.2, 1.5, 0.5], color: [0xffffff, 0xff8000, 0x2040ff, 0x000000], alpha: [0, 1, 0.3], acceleration: { x: 0, y: 5 } };
  await compare('still', {}, { count: 1, steps: 1, spin: 0 });
  await compare('all ramps', looks);
  await compare('many', { ...looks, size: 0.25 }, { count: 3000, steps: 50 });
  await compare('a change of wind', looks);
  await compare('on whole pixels', { ...looks, size: 0.25 }, { count: 300, spin: 0 }, undefined, undefined, 0.25);
  for (const blend of ['add', 'multiply', 'screen', 'erase', 'overlay'] as const) {
    await compare(blend, { ...looks, blend }, {}, (items) => ({ items: [box({ tint: 0x80a0c0 }), ...items] }));
  }
  const turned = { a: 0.8, b: 0.6, c: -0.9, d: 1.2, tx: 1, ty: -0.5 };
  await compare('turned and stretched', looks, {}, undefined, turned);
  await compare('turned camera', looks, {}, (items) => ({ items, camera: { x: 1, y: 0.5, width: 9, height: 6, rotation: 0.7 } }));
  await compare('between others', looks, {}, (items) => ({ items: [box({ tint: 0x406080, z: -1 }), ...items, box({ width: 1, height: 9, tint: 0xffff00, z: 1 }), { ...items[0]!, tx: 3, z: 2 } as DrawItem] }));
  const effects: EffectDraw[] = [{ kind: 'outline', enabled: true, ...{ color: 0xff0000, width: 0.1 } }];
  await compare('a group', looks, {}, (items) => ({ items: [group(items, { effects, alpha: 0.7 })] }));
  await compare('masked', looks, {}, (items) => ({ items: [group([box({ tint: 0xff80ff, width: 12, height: 8 })], { mask: items })] }));
  const lamp = { ...box({ tx: -3, width: 16, height: 16, blend: 'add' }), distance: 0.1 } as LightItem;
  await compare('in the light', { ...looks, color: 0xffffff }, {}, (items) => ({ items: [box({ normalMap: toLeft }), ...items], light: { ambient: 0x000000, lights: [lamp] } }));
  const viewport = (x: number) => ({ x, y: 0, width: 0.5, height: 1 });
  await compare('two views', looks, {}, (items) => ({ items, camera: { ...camera, width: 6 }, viewport: viewport(0.5) }));
  await compare('20 colors', { size: 1, color: Array.from({ length: 20 }, (_, i) => 0x0c0c0c * i), alpha: [1, 0] });
  renderer.destroy();
  return result;
}

/**
 * How long a frame takes in the game itself, in milliseconds, without the browser's and the GPU's work.
 * With `waits`, all of it.
 */
export async function timeParticles(backend: RendererBackend, count: number, waits = false): Promise<{ mesh: number; field: number }> {
  const renderer = await createRenderer(makeCanvas(WIDTH, HEIGHT), backend);
  const texture = renderer.createTexture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) });
  // So small that the software GPU of the test has nothing to fill.
  const look: ParticleLook = { size: 1e-5, color: [0xffffff, 0xff0000], alpha: [1, 0], blend: 'normal', acceleration: { x: 0, y: 1 } };
  const time = async (store: ParticleStore): Promise<number> => {
    const random = makeRandom();
    const list = new DrawList();
    const frame = async (births: number): Promise<void> => {
      store.move(1 / 60);
      for (let i = 0; i < births; i++) store.add(0, 0, random() - 0.5, random() - 0.5, 0, 0, 1 + random(), 0, 0);
      store.draw(list.begin({ x: 0, y: 0, width: 12, height: 8, sharpness: 16, layers: null }), IDENTITY, 0);
      const picture = { views: [{ camera, items: list.items }], background: 0 };
      if (waits) await renderer.capture(picture);
      else renderer.render(picture);
    };
    for (let i = 0; i < 10; i++) await frame(count / 10);
    const start = performance.now();
    for (let i = 0; i < 20; i++) await frame(count / 90);
    return (performance.now() - start) / 20;
  };
  const result = { mesh: await time(new QuadParticles([texture], look)), field: await time(new FieldParticles([texture], count * 2, look)) };
  renderer.destroy();
  return result;
}
