import { Texture as PixiTexture } from 'pixi.js';
import { beforeEach, describe, expect, test } from 'vitest';
import type { DrawNode } from '../../src/render/drawNode.ts';
import { DrawScene } from '../../src/render/drawScene.ts';
import type { CameraView, SpriteDraw, TextureFilter } from '../../src/render/types.ts';

const CANVAS = { width: 100, height: 80 };
/** 10 pixels per meter, with (0, 0) in the middle. */
const CAMERA: CameraView = { x: 0, y: 0, width: 10, height: 8, rotation: 0 };

function makeTexture(filter: TextureFilter = 'linear') {
  return {
    width: 4,
    height: 4,
    filter,
    destroyed: false,
    pixi: PixiTexture.EMPTY,
    destroy() {},
  };
}

let textures: Set<unknown>;
let scene: DrawScene;
let texture: ReturnType<typeof makeTexture>;

beforeEach(() => {
  texture = makeTexture();
  textures = new Set([texture]);
  scene = new DrawScene(textures, texture as never, () => {
    throw new Error('There are no particles here.');
  });
});

/** One square meter in the middle of the view. */
function makeSprite(changes: Partial<SpriteDraw> = {}): SpriteDraw {
  return {
    ...{
      texture,
      frame: null,
      a: 1,
      b: 0,
      c: 0,
      d: 1,
      tx: 0,
      ty: 0,
      width: 1,
      height: 1,
    },
    ...{
      anchorX: 0,
      anchorY: 0,
      flipX: false,
      flipY: false,
      tint: 0xffffff,
      alpha: 1,
      z: 0,
    },
    ...changes,
  };
}

/** The tints of the nodes in drawing order. */
function drawnTints(): number[] {
  return scene.container.children.map((node) => {
    const { color } = (node as DrawNode).element;
    const [red, green, blue] = [color & 0xff, (color >> 8) & 0xff, (color >> 16) & 0xff];
    return (red << 16) | (green << 8) | blue;
  });
}

/** Where the corners of the only sprite end up on the canvas: left top, right top, left bottom. */
function cornersOnCanvas(sprite: SpriteDraw, camera = CAMERA): number[][] {
  scene.update([sprite], camera, CANVAS);
  const matrix = scene.view.clone().append(scene.container.children[0]!.localTransform);
  return [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 0, y: 1 },
  ].map((corner) => {
    const { x, y } = matrix.apply(corner);
    return [x, y];
  });
}

function expectCorners(actual: number[][], expected: number[][]): void {
  actual.flat().forEach((value, i) => expect(value).toBeCloseTo(expected.flat()[i]!, 6));
}

describe('placing', () => {
  test('keeps shear and mirroring exactly', () => {
    const matrix = { a: -1.25, b: 0.3, c: 0.7, d: 0.9 };
    scene.update([makeSprite({ ...matrix, tx: 0.1, ty: 0.2 })], CAMERA, CANVAS);
    expect(scene.container.children[0]!.localTransform).toMatchObject({
      ...matrix,
      ...{ tx: 0.1, ty: 0.2 },
    });
  });

  test('applies size, anchor and flips before the matrix', () => {
    const sprite = {
      tx: 1,
      ty: -1,
      width: 2,
      height: 1,
      anchorX: 0.25,
      anchorY: 1,
    };
    expectCorners(cornersOnCanvas(makeSprite(sprite)), [
      [55, 20],
      [75, 20],
      [55, 30],
    ]);
    expectCorners(cornersOnCanvas(makeSprite({ ...sprite, flipX: true, flipY: true })), [
      [75, 30],
      [55, 30],
      [75, 20],
    ]);
  });

  test('is seen from the camera, also far from the center of the world', () => {
    const camera = { ...CAMERA, x: 1e7 + 3, y: -2e7, rotation: Math.PI / 2 };
    // One meter below the camera, which is to the right on a camera turned clockwise.
    expectCorners(cornersOnCanvas(makeSprite({ tx: 1e7 + 3, ty: -2e7 + 1 }), camera), [
      [60, 40],
      [60, 30],
      [70, 40],
    ]);
    const { tx, ty } = scene.container.children[0]!.localTransform;
    expect(Math.max(Math.abs(tx), Math.abs(ty)), 'small enough for 32 bits').toBeLessThan(600);
  });

  test('moves nearest sprites, and only those, a sixteenth of a pixel up and left', () => {
    const nearest = makeTexture('nearest');
    textures.add(nearest);
    for (const rotation of [0, 1]) {
      const camera = { ...CAMERA, rotation };
      const [linearCorner] = cornersOnCanvas(makeSprite(), camera);
      const [nearestCorner] = cornersOnCanvas(makeSprite({ texture: nearest }), camera);
      expect(nearestCorner![0]).toBeCloseTo(linearCorner![0]! - 1 / 16, 6);
      expect(nearestCorner![1]).toBeCloseTo(linearCorner![1]! - 1 / 16, 6);
    }
  });
});

describe('choosing and ordering', () => {
  test('drops what is outside of the view, invisible, broken or destroyed', () => {
    const gone = { ...makeTexture(), destroyed: true };
    const dropped = [
      { tx: 5 },
      { tx: -6 },
      { ty: 4 },
      { ty: -5 },
      { alpha: 0 },
      { alpha: NaN },
      { tx: NaN },
      { texture: gone },
    ];
    const kept = [{ tx: 4.9 }, { tx: -5.9 }, { ty: 3.9 }, { ty: -4.9 }, { tx: 5.5, a: -1 }];
    scene.update(dropped.map(makeSprite), CAMERA, CANVAS);
    expect(scene.count).toBe(0);
    scene.update([...dropped, ...kept].map(makeSprite), CAMERA, CANVAS);
    expect(scene.count).toBe(kept.length);
  });

  test('draws lower z first, and equal z in the order given', () => {
    const depths = [3, -1.5, 0, 3, -0, -Infinity, 0.25, -1.5];
    const sprites = depths.map((z, i) => makeSprite({ z, tint: i }));
    scene.update(sprites, CAMERA, CANVAS);
    expect(drawnTints()).toEqual([5, 1, 7, 2, 4, 6, 0, 3]);
  });

  test('refuses a texture that it does not know', () => {
    const sprite = makeSprite({ texture: makeTexture() });
    expect(() => scene.update([sprite], CAMERA, CANVAS)).toThrow('made by another renderer');
  });
});

describe('from frame to frame', () => {
  test('keeps its nodes, and touches only those that changed', () => {
    const sprites = [0, 1, 2].map((tint) => ({ ...makeSprite({ tint }) }));
    scene.update(sprites, CAMERA, CANVAS);
    const nodes = [...scene.container.children];
    const changes = (): number[] => nodes.map((node) => node._didContainerChangeTick);
    const before = changes();

    // Moving the camera changes no sprite.
    scene.update(sprites, { ...CAMERA, x: 0.5, rotation: 0.1 }, CANVAS);
    expect(changes()).toEqual(before);

    Object.assign(sprites[1]!, { tx: 1 });
    scene.update(sprites, CAMERA, CANVAS);
    expect(scene.container.children).toEqual(nodes);
    expect(changes()).toEqual([before[0], before[1]! + 1, before[2]]);
  });

  test('follows sprites that come, go and change places', () => {
    const show = (...tints: number[]): number[] => {
      scene.update(
        tints.map((tint) => makeSprite({ tint })),
        CAMERA,
        CANVAS,
      );
      return drawnTints();
    };
    for (const tints of [[1, 2, 3], [3, 1], [], [4, 3, 2, 1], [2]]) {
      expect(show(...tints)).toEqual(tints);
    }
  });
});
