import { describe, expect, test } from 'vitest';
import { INSTANCE_WORDS } from '../../src/render/instanceLayout.ts';
import { SpriteBatcher } from '../../src/render/spriteBatcher.ts';
import { SpriteTexture } from '../../src/render/spriteTexture.ts';
import type { CameraView, SpriteDraw, TextureFilter } from '../../src/render/types.ts';

const CANVAS = { width: 800, height: 600 };

/** 8 × 6 meters around the origin: x from -4 to 4 and y from -3 to 3. */
const CAMERA: CameraView = { x: 0, y: 0, width: 8, height: 6, rotation: 0 };

type TestTexture = SpriteTexture<string>;

function makeTexture(name = 'texture', filter: TextureFilter = 'linear'): TestTexture {
  return new SpriteTexture(64, 32, filter, name, () => {});
}

const TEXTURE = makeTexture();

/** 1 × 1 meter with its center at the origin. */
function makeSprite(changes: Partial<SpriteDraw> = {}): SpriteDraw {
  return {
    texture: TEXTURE,
    frame: null,
    a: 1,
    b: 0,
    c: 0,
    d: 1,
    tx: 0,
    ty: 0,
    width: 1,
    height: 1,
    anchorX: 0.5,
    anchorY: 0.5,
    flipX: false,
    flipY: false,
    tint: 0xffffff,
    alpha: 1,
    z: 0,
    ...changes,
  };
}

function turned(angle: number, scaleX = 1, scaleY = 1): Partial<SpriteDraw> {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { a: cos * scaleX, b: sin * scaleX, c: -sin * scaleY, d: cos * scaleY };
}

function build(
  sprites: readonly SpriteDraw[],
  camera: Partial<CameraView> = {},
): SpriteBatcher<string> {
  const batcher = new SpriteBatcher<string>();
  batcher.build(sprites, { ...CAMERA, ...camera }, CANVAS);
  return batcher;
}

function countVisible(sprite: Partial<SpriteDraw>, camera: Partial<CameraView> = {}): number {
  return build([makeSprite(sprite)], camera).spriteCount;
}

/** The numbers of record `index`, with the corners in canvas pixels, y down. */
function readRecord(batcher: SpriteBatcher<string>, index = 0) {
  const start = index * INSTANCE_WORDS;
  const floats = batcher.instances.slice(start, start + INSTANCE_WORDS);
  const [rightX, rightY, downX, downY, cornerX, cornerY] = floats as unknown as number[];
  const toPixels = (clipX: number, clipY: number): [number, number] => [
    round(((clipX + 1) / 2) * CANVAS.width),
    round(((1 - clipY) / 2) * CANVAS.height),
  ];
  return {
    topLeft: toPixels(cornerX!, cornerY!),
    topRight: toPixels(cornerX! + rightX!, cornerY! + rightY!),
    bottomLeft: toPixels(cornerX! + downX!, cornerY! + downY!),
    texels: Array.from(floats.slice(6, 10)),
    tint: Array.from(new Uint8Array(floats.buffer, 40, 3)),
    alpha: floats[11],
  };
}

function round(value: number): number {
  return Math.round(value * 100) / 100 + 0;
}

/** The order in which sprites are drawn, read from the tint that `numbered` gave them. */
function readOrder(batcher: SpriteBatcher<string>): number[] {
  return Array.from({ length: batcher.spriteCount }, (_, i) => {
    const [red, green, blue] = readRecord(batcher, i).tint;
    return red! * 65536 + green! * 256 + blue!;
  });
}

function numbered(sprites: readonly Partial<SpriteDraw>[]): SpriteDraw[] {
  return sprites.map((sprite, index) => makeSprite({ ...sprite, tint: index }));
}

function readBatches(batcher: SpriteBatcher<string>): [string, number, number][] {
  return batcher.batches
    .slice(0, batcher.batchCount)
    .map(({ texture, first, count }) => [texture.handle, first, count]);
}

describe('records', () => {
  // The canvas has 100 pixels per meter, and the world's origin is at (400, 300).

  test('place the corners in the view', () => {
    const batcher = build([makeSprite({ tx: 1, ty: 2, width: 2, height: 1 })]);
    expect(readRecord(batcher)).toMatchObject({
      topLeft: [400, 450],
      topRight: [600, 450],
      bottomLeft: [400, 550],
    });
  });

  test('apply the anchor before the matrix', () => {
    const quarterTurn = { a: 0, b: 2, c: -2, d: 0 };
    const batcher = build([makeSprite({ ...quarterTurn, anchorX: 0, anchorY: 1 })]);
    // The bottom left corner is at the origin. Turned clockwise, up becomes right.
    expect(readRecord(batcher)).toMatchObject({
      topLeft: [600, 300],
      topRight: [600, 500],
      bottomLeft: [400, 300],
    });
  });

  test('apply shear', () => {
    const batcher = build([makeSprite({ c: 0.5, anchorX: 0, anchorY: 0 })]);
    expect(readRecord(batcher)).toMatchObject({
      topLeft: [400, 300],
      topRight: [500, 300],
      bottomLeft: [450, 400],
    });
  });

  test('follow the camera, which turns clockwise', () => {
    const sprite = makeSprite({ tx: 11, ty: 5, anchorX: 0, anchorY: 0 });
    const camera = { x: 10, y: 5, width: 4, height: 3, rotation: Math.PI / 2 };
    // One meter right of the camera is up on its screen, and a meter is 200 pixels.
    expect(readRecord(build([sprite], camera))).toMatchObject({
      topLeft: [400, 100],
      topRight: [400, -100],
      bottomLeft: [600, 100],
    });
  });

  test('stay exact far from the origin of the world', () => {
    const far = 1e7;
    const batcher = build([makeSprite({ tx: far + 0.01, anchorX: 0 })], { x: far });
    expect(readRecord(batcher).topLeft[0]).toBeCloseTo(401, 1);
  });

  test('show the whole texture or a frame of it, flipped or not', () => {
    const frame = { x: 8, y: 4, width: 16, height: 10 };
    const texels = (sprite: Partial<SpriteDraw>) => readRecord(build([makeSprite(sprite)])).texels;
    expect(texels({})).toEqual([0, 0, 64, 32]);
    expect(texels({ flipX: true })).toEqual([64, 0, 0, 32]);
    expect(texels({ frame })).toEqual([8, 4, 24, 14]);
    expect(texels({ frame, flipX: true })).toEqual([24, 4, 8, 14]);
    expect(texels({ frame, flipY: true })).toEqual([8, 14, 24, 4]);
  });

  test('hold the tint as red, green and blue, and alpha up to 1', () => {
    const batcher = build([makeSprite({ tint: 0x123456, alpha: 0.25 }), makeSprite({ alpha: 7 })]);
    expect(readRecord(batcher, 0)).toMatchObject({ tint: [0x12, 0x34, 0x56], alpha: 0.25 });
    expect(readRecord(batcher, 1)).toMatchObject({ tint: [255, 255, 255], alpha: 1 });
  });

  test('move sprites with the nearest filter by less than a tenth of a pixel', () => {
    const texture = makeTexture('nearest', 'nearest');
    const { topLeft } = readRecord(build([makeSprite({ texture })]));
    expect(topLeft).toEqual([350 - 0.06, 250 - 0.06]);
  });
});

describe('sprites that are left out', () => {
  test.each([
    ['left', { tx: -4 }, { tx: -4.51 }],
    ['right', { tx: 4.49 }, { tx: 4.51 }],
    ['top', { ty: -3.49 }, { ty: -3.51 }],
    ['bottom', { ty: 3.49 }, { ty: 3.51 }],
  ])('are past the %s edge', (_, inside, outside) => {
    expect(countVisible(inside)).toBe(1);
    expect(countVisible(outside)).toBe(0);
  });

  test('depend on the anchor', () => {
    expect(countVisible({ tx: 4.1, anchorX: 0 })).toBe(0);
    expect(countVisible({ tx: 4.1, anchorX: 1 })).toBe(1);
  });

  test('depend on rotation, scale and shear', () => {
    // 3 meters long and past the right edge until it is turned, or the other way around.
    const long = { tx: 5, width: 3, height: 0.1 };
    expect(countVisible(long)).toBe(1);
    expect(countVisible({ ...long, ...turned(Math.PI / 2) })).toBe(0);
    expect(countVisible({ tx: 4.6 })).toBe(0);
    expect(countVisible({ tx: 4.6, ...turned(Math.PI / 4) })).toBe(1);

    expect(countVisible({ tx: 4.5, anchorX: 0 })).toBe(0);
    expect(countVisible({ tx: 4.5, anchorX: 0, a: -1 })).toBe(1);
    expect(countVisible({ ty: 3.5, anchorY: 0 })).toBe(0);
    expect(countVisible({ ty: 3.5, anchorY: 0, d: -1 })).toBe(1);

    expect(countVisible({ tx: 5, c: 0 })).toBe(0);
    expect(countVisible({ tx: 5, c: 2 })).toBe(1);
  });

  test('depend on the camera', () => {
    expect(countVisible({ tx: 20 })).toBe(0);
    expect(countVisible({ tx: 20 }, { x: 22 })).toBe(1);
    // Above the view, but seen by a camera on its side.
    expect(countVisible({ ty: -3.8 })).toBe(0);
    expect(countVisible({ ty: -3.8 }, { rotation: Math.PI / 2 })).toBe(1);
    expect(countVisible({ tx: 3.8 }, { rotation: Math.PI / 2 })).toBe(0);
    expect(countVisible({ tx: 3 }, { width: 4 })).toBe(0);
  });

  test('do not include one that covers the whole view', () => {
    expect(countVisible({ width: 1000, height: 1000 })).toBe(1);
    expect(countVisible({ width: 1000, height: 1000, ...turned(1) })).toBe(1);
  });

  test('never include one with a point in the view', () => {
    let seed = 1;
    const random = (from: number, to: number): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return from + (seed / 2 ** 32) * (to - from);
    };
    let kept = 0;
    for (let i = 0; i < 2000; i++) {
      const sprite = makeSprite({
        ...turned(random(0, 7), random(-2, 2), random(-2, 2)),
        tx: random(-9, 9),
        ty: random(-9, 9),
        width: random(0.1, 4),
        height: random(0.1, 4),
        anchorX: random(-1, 2),
        anchorY: random(-1, 2),
      });
      const camera = { ...CAMERA, x: random(-2, 2), y: random(-2, 2), rotation: random(-4, 4) };
      const isKept = build([sprite], camera).spriteCount === 1;
      if (hasPointInView(sprite, camera)) expect(isKept, JSON.stringify(sprite)).toBe(true);
      if (isKept) kept++;
    }
    // About half of them can be seen, so both answers were tried.
    expect(kept).toBeGreaterThan(400);
    expect(kept).toBeLessThan(1600);
  });

  test('include invisible and broken ones', () => {
    const destroyed = makeTexture();
    destroyed.destroy();
    expect(countVisible({ alpha: 0 })).toBe(0);
    expect(countVisible({ alpha: -1 })).toBe(0);
    expect(countVisible({ alpha: NaN })).toBe(0);
    expect(countVisible({ tx: NaN })).toBe(0);
    expect(countVisible({ width: Infinity })).toBe(0);
    expect(countVisible({ texture: destroyed })).toBe(0);
  });
});

/** Looks at a grid of points on the sprite, without using the code under test. */
function hasPointInView(sprite: SpriteDraw, camera: CameraView): boolean {
  const steps = 12;
  for (let row = 0; row <= steps; row++) {
    for (let column = 0; column <= steps; column++) {
      const x = (column / steps - sprite.anchorX) * sprite.width;
      const y = (row / steps - sprite.anchorY) * sprite.height;
      const fromCameraX = sprite.a * x + sprite.c * y + sprite.tx - camera.x;
      const fromCameraY = sprite.b * x + sprite.d * y + sprite.ty - camera.y;
      const distance = Math.hypot(fromCameraX, fromCameraY);
      const angle = Math.atan2(fromCameraY, fromCameraX) - camera.rotation;
      const isInside =
        Math.abs(distance * Math.cos(angle)) < camera.width / 2 - 1e-6 &&
        Math.abs(distance * Math.sin(angle)) < camera.height / 2 - 1e-6;
      if (isInside) return true;
    }
  }
  return false;
}

/** Indices of the depths, lowest first. `Array.sort` is stable. */
function sortStable(depths: readonly number[]): number[] {
  const compare = (a: number, b: number): number => (a === b ? 0 : a < b ? -1 : 1);
  return depths.map((_, i) => i).sort((i, j) => compare(depths[i]!, depths[j]!));
}

describe('drawing order', () => {
  test('is the given one when z is equal or already rises', () => {
    expect(readOrder(build(numbered([{ z: 1 }, { z: 1 }, { z: 1 }])))).toEqual([0, 1, 2]);
    expect(readOrder(build(numbered([{ z: -1 }, { z: 0 }, { z: 0 }, { z: 2 }])))).toEqual([
      0, 1, 2, 3,
    ]);
  });

  test('is by z, and stable', () => {
    const depths = [
      ...[3, -1, 0, -0, 0.5, -1, 1e-300, -1e300, 0, 1e300, -0.5, Infinity, 3, -Infinity],
      // Neighbours that differ only in their last bit.
      ...[-1, -1 - Number.EPSILON, 1 + Number.EPSILON, 1],
    ];
    expect(readOrder(build(numbered(depths.map((z) => ({ z })))))).toEqual(sortStable(depths));
  });

  test.each([
    ['few layers', (i: number) => (i * 7919) % 5],
    ['all different', (i: number) => Math.sin(i * 12.9898) * 1000],
    ['falling', (i: number) => -i],
  ])('is right for many sprites: %s', (_, depthOf) => {
    const depths = Array.from({ length: 5000 }, (_, i) => depthOf(i));
    expect(readOrder(build(numbered(depths.map((z) => ({ z })))))).toEqual(sortStable(depths));
  });

  test('skips the sprites that are left out', () => {
    const sprites = [{ z: 2 }, { z: 9, tx: 100 }, { z: 1 }, { z: 0, alpha: 0 }, { z: 0 }];
    expect(readOrder(build(numbered(sprites)))).toEqual([4, 2, 0]);
  });
});

describe('batches', () => {
  const a = makeTexture('a');
  const b = makeTexture('b');

  test('join sprites that follow each other with the same texture', () => {
    const textures = [a, a, b, a, a, a];
    const batcher = build(textures.map((texture) => makeSprite({ texture })));
    expect(readBatches(batcher)).toEqual([
      ['a', 0, 2],
      ['b', 2, 1],
      ['a', 3, 3],
    ]);
  });

  test('are made after sorting and dropping', () => {
    const batcher = build([
      makeSprite({ texture: a, z: 1 }),
      makeSprite({ texture: b, z: 2 }),
      makeSprite({ texture: a, z: 1 }),
      makeSprite({ texture: b, z: 1, tx: 100 }),
      makeSprite({ texture: b, z: 0 }),
      makeSprite({ texture: a, z: 1 }),
    ]);
    expect(readBatches(batcher)).toEqual([
      ['b', 0, 1],
      ['a', 1, 3],
      ['b', 4, 1],
    ]);
  });

  test('are none without sprites', () => {
    expect(readBatches(build([]))).toEqual([]);
  });
});

test('a batcher gives the right frame each time, and keeps its memory', () => {
  const a = makeTexture('a');
  const b = makeTexture('b');
  const batcher = new SpriteBatcher<string>();
  const memory = new Set<Float32Array>();
  const batchObjects = new Set<object>();
  for (let frame = 0; frame < 20; frame++) {
    // From 1 to 3000 sprites, going up and down. The z falls in odd frames.
    const count = frame === 0 ? 3000 : 1 + ((frame * 977) % 3000);
    const sprites = Array.from({ length: count }, (_, i) =>
      makeSprite({ tint: i, z: frame % 2 === 0 ? 0 : -i, texture: i < count / 2 ? a : b }),
    );
    batcher.build(sprites, CAMERA, CANVAS);

    const given = sprites.map((_, i) => i);
    expect(readOrder(batcher)).toEqual(frame % 2 === 0 ? given : given.reverse());
    expect(readBatches(batcher).reduce((sum, [, , size]) => sum + size, 0)).toBe(count);
    expect(batcher.batchCount).toBe(count === 1 ? 1 : 2);
    memory.add(batcher.instances);
    batcher.batches.forEach((batch) => batchObjects.add(batch));
  }
  expect(memory.size).toBeLessThanOrEqual(2);
  expect(batchObjects.size).toBe(2);
});
