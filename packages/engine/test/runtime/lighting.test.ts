import { describe, expect, test } from 'vitest';
import { Assets, Lighting } from '../../src/incline.ts';
import type { LightDraw, MeshDraw, SpriteDraw } from '../../src/render/types.ts';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import type { ShapeDef } from '../../src/physics/types.ts';
import type { Platform } from '../../src/runtime/launch.ts';
import { startTestGame } from './fakes.ts';
import { createPhysicsWorld } from './real-physics.ts';

const images = { 'wall.png': [32, 32], 'wall_n.png': [32, 32], 'other_n.png': [16, 16] } as const;

async function start() {
  const result = await startTestGame({
    nodes: [
      { name: 'Wall', sprite: { texture: 'wall.png', normalMap: 'wall_n.png' } },
      { name: 'Frame', sprite: { texture: 'wall.png', normalMap: 'wall_n.png', fit: 'tile', size: [3, 3] } },
      { name: 'Plain', sprite: { texture: 'wall.png', fit: 'tile' } },
      { name: 'Lamp', position: [1, 1], light: { radius: 4, height: 2 } },
    ],
    images,
  });
  await Assets.load(['other_n.png']);
  Lighting.enabled = true;
  const look = () => {
    result.game.advance(1 / 60);
    const { items, light } = result.renderer.lastPicture!.views[0]!;
    return { items: items as readonly (SpriteDraw | MeshDraw)[], lights: light!.lights };
  };
  return { ...result, look };
}

describe('lights and normal maps', () => {
  test('a sprite is drawn with its normal map, however it fills its size', async () => {
    const { game, look } = await start();
    const map = Assets.texture('wall_n.png');
    expect(look().items.map(({ normalMap }) => normalMap ?? null)).toEqual([map, map, null]);
    const other = Assets.texture('other_n.png');
    game.scene.find('Wall')!.sprite.normalMap = null;
    game.scene.find('Frame')!.sprite.normalMap = null;
    game.scene.find('Plain')!.sprite.normalMap = other;
    expect(look().items.map(({ normalMap }) => normalMap ?? null)).toEqual([null, null, other]);
  });

  test('the height of a light counts in parts of its radius', async () => {
    const { game, look } = await start();
    expect(look().lights.map(({ distance }) => distance)).toEqual([0.5]);
    const { light } = game.scene.find('Lamp')!;
    light.height = 1;
    light.radius = 10;
    expect(look().lights.map(({ distance }) => distance)).toEqual([0.1]);
    light.height = -3;
    expect(look().lights.map(({ distance }) => distance)).toEqual([0]);
  });
});

/** Whether light gets to a place in the world. */
function isLit({ lights }: LightDraw, x: number, y: number): boolean {
  return lights.some((light) => {
    const { mesh, tx, ty } = light as MeshDraw;
    const at = (corner: number): [number, number] => [mesh.positions[2 * corner]! + tx - x, mesh.positions[2 * corner + 1]! + ty - y];
    for (let index = 0; index < mesh.indexCount; index += 3) {
      const [a, b, c] = [0, 1, 2].map((corner) => at(mesh.indices[index + corner]!)) as [[number, number], [number, number], [number, number]];
      const sides = [[a, b], [b, c], [c, a]].map(([one, other]) => one![0] * other![1] - one![1] * other![0]);
      // Triangles without an area draw nothing, though a place in line with one is on all of its sides.
      if (Math.abs(sides[0]! + sides[1]! + sides[2]!) < 1e-9) continue;
      if (sides.every((side) => side >= 0) || sides.every((side) => side <= 0)) return true;
    }
    return false;
  });
}

describe('directional lights', () => {
  const DOWN = Math.PI / 2;

  async function shine(nodes: readonly NodeDef[]) {
    const result = await startTestGame({ nodes });
    Lighting.enabled = true;
    const look = () => {
      result.game.advance(1 / 60);
      return result.renderer.lastPicture!.views.map(({ light }) => light!);
    };
    return { ...result, look };
  }
  const box = (name: string, position: [number, number], size: number): NodeDef => ({
    name, position, occluder: { points: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => [x! * size / 2, y! * size / 2]) },
  });
  const corners = [[0, 0], [-19, -11], [19, -11], [19, 11], [-19, 11]] as const;

  test('shine on the whole view, wherever the node is', async () => {
    const { game, look } = await shine([{ name: 'Sun', position: [900, -70], light: { kind: 'directional', radius: 1 } }]);
    expect(corners.map(([x, y]) => isLit(look()[0]!, x, y))).toEqual(corners.map(() => true));
    game.scene.find('Sun')!.light.intensity = 0;
    expect(look()[0]!.lights).toEqual([]);
  });

  test('come from the same side everywhere, as steep as their height says', async () => {
    const { game, look } = await shine([{ name: 'Sun', rotation: DOWN, light: { kind: 'directional', height: 2 } }]);
    const comesFrom = () => {
      const { mesh, distance } = look()[0]!.lights[0] as MeshDraw & { distance: number };
      const uvs = Array.from({ length: mesh.vertexCount }, (_, corner) => [mesh.uvs[2 * corner]!, mesh.uvs[2 * corner + 1]!]);
      expect(new Set(uvs.map(String)).size).toBe(1);
      expect(mesh.texture).toBeNull();
      return { x: 1 - 2 * uvs[0]![0]!, y: 1 - 2 * uvs[0]![1]!, distance };
    };
    let from = comesFrom();
    expect([from.x, from.y, from.distance]).toEqual([expect.closeTo(0), expect.closeTo(-1), 2]);
    game.scene.find('Sun')!.rotation = 0;
    from = comesFrom();
    expect([from.x, from.y]).toEqual([expect.closeTo(-1), expect.closeTo(0)]);
  });

  test('cast shadows that are as wide as what is in the way and go on without end', async () => {
    const { game, look } = await shine([
      { name: 'Sun', rotation: DOWN, light: { kind: 'directional', shadows: true } },
      box('Box', [2, -3], 2),
      // Far above the view, and beside it.
      box('Cloud', [-6, -200], 4),
      box('Wall', [500, 0], 4),
    ]);
    const lit = (): boolean[] => {
      const [light] = look();
      return [[2, -5], [2, -3], [2, 0], [2, 10], [0.9, 0], [3.1, 0], [-6, 0], [-3.9, 0], [-8.1, 0]].map(([x, y]) => isLit(light!, x!, y!));
    };
    // The box itself is lit, as with other lights.
    expect(lit()).toEqual([true, true, false, false, true, true, false, true, true]);
    game.scene.find('Box')!.occluder.enabled = false;
    expect(lit()).toEqual([true, true, true, true, true, true, false, true, true]);
    game.scene.find('Sun')!.light.shadows = false;
    expect(lit().every(Boolean)).toBe(true);
  });

  test('come in at an angle', async () => {
    const { look } = await shine([
      { name: 'Sun', rotation: Math.PI / 4, light: { kind: 'directional', shadows: true } },
      box('Box', [0, 0], 2),
    ]);
    const [light] = look();
    expect(isLit(light!, 3, 2.9)).toBe(false);
    expect(isLit(light!, -3, -2.9)).toBe(true);
    expect(isLit(light!, 3, 0)).toBe(true);
    expect(isLit(light!, 0, 3)).toBe(true);
  });

  test('shine on what each camera sees', async () => {
    const { game, look } = await shine([
      { name: 'Sun', light: { kind: 'directional' } },
      { name: 'Left', camera: {} },
      { name: 'Right', position: [300, 0], camera: {} },
    ]);
    game.scene.find('Left')!.camera.makeCurrent();
    game.scene.find('Right')!.camera.split = true;
    const [left, right] = look();
    expect([isLit(left!, 0, 0), isLit(left!, 300, 0)]).toEqual([true, false]);
    expect([isLit(right!, 0, 0), isLit(right!, 300, 0)]).toEqual([false, true]);
  });
});

type Inside = (x: number, y: number) => boolean;

/** Light gets into a shape and through it, but never out of it. */
function shouldBeLit(inside: Inside, from: readonly [number, number], x: number, y: number): boolean {
  let wasInside = false;
  for (let step = 0; step <= 400; step++) {
    const part = step / 400;
    const isInside = inside(from[0] + (x - from[0]) * part, from[1] + (y - from[1]) * part);
    if (wasInside && !isInside) return false;
    wasInside = isInside;
  }
  return true;
}

/** Which places are lit though they shouldn't be, or dark, looking at some all around the origin. */
function wrongPlaces(light: LightDraw, inside: Inside, lamp: readonly [number, number]): string[] {
  const wrong: string[] = [];
  for (let x = -3.05; x <= 3.1; x += 0.3) {
    for (let y = -3.05; y <= 3.1; y += 0.3) {
      const expected = shouldBeLit(inside, lamp, x, y);
      // The outline of something round has corners, and light ends a little before it, so places at a border don't count.
      const isAtBorder = [[-0.15, 0], [0.15, 0], [0, -0.15], [0, 0.15]].some(([dx, dy]) => (
        shouldBeLit(inside, lamp, x + dx!, y + dy!) !== expected || inside(x + dx!, y + dy!) !== inside(x, y)));
      if (!isAtBorder && isLit(light, x, y) !== expected) wrong.push(`lamp at ${lamp}: ${x.toFixed(2)}, ${y.toFixed(2)} should be ${expected ? 'lit' : 'dark'}`);
    }
  }
  return wrong;
}

/** In the middle, right below it, elsewhere inside, and outside on two sides. */
const LAMPS: readonly (readonly [number, number])[] = [[0, 0], [0, 0.05], [0.2, -0.25], [3.2, 0.1], [-2.4, -2.3]];

/**
 * Triangles that a graphics card would turn over, as it moves corners to a grid of 1/256 of a pixel, and sides
 * in the middle of the light that belong to only one triangle. Both leave single pixels that are too bright or dark.
 */
function hairlines({ lights }: LightDraw): string[] {
  return lights.flatMap((light) => {
    const { mesh, tx, ty } = light as MeshDraw;
    const place = (corner: number): [number, number] =>
      [mesh.positions[2 * corner]! + tx, mesh.positions[2 * corner + 1]! + ty].map((value) => Math.round(value * 32 * 256)) as [number, number];
    const found: string[] = [];
    const sides = new Map<string, number>();
    for (let index = 0; index < mesh.indexCount; index += 3) {
      const corners = [0, 1, 2].map((corner) => mesh.indices[index + corner]!);
      const [a, b, c] = corners.map(place) as [[number, number], [number, number], [number, number]];
      const area = ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2 / 256 ** 2;
      // Right at the lamp, two corners can be in nearly the same direction. That matters to one picture in a hundred.
      if (area < -0.01) found.push(`triangle ${index / 3} is turned over, with ${-area} pixels`);
      [[a, b], [b, c], [c, a]].forEach(([one, other]) => {
        if (String(one) === String(other)) return;
        const back = `${other} ${one}`;
        if (sides.get(back) === 1) sides.delete(back);
        else sides.set(`${one} ${other}`, (sides.get(`${one} ${other}`) ?? 0) + 1);
      });
    }
    // What is left goes around the light, so each corner has as many sides that arrive as leave.
    const balance = new Map<string, number>();
    for (const [side, count] of sides) {
      if (count > 1) found.push(`${side} is there ${count} times`);
      const [one, other] = side.split(' ') as [string, string];
      balance.set(one, (balance.get(one) ?? 0) + 1);
      balance.set(other, (balance.get(other) ?? 0) - 1);
    }
    const [middle] = mesh.vertexCount > 0 ? [String(place(0))] : [];
    if (middle !== undefined && mesh.texture !== null) for (const side of sides.keys()) if (side.split(' ').includes(middle)) found.push(`${side} has no neighbor`);
    return found;
  });
}

describe('shadows of bodies', () => {
  /** Each kind of shape, and what is in it by a formula of its own. */
  const shapes: Record<string, { readonly def: ShapeDef; readonly inside: Inside }> = {
    box: { def: { kind: 'box', width: 3, height: 2 }, inside: (x, y) => Math.abs(x) < 1.5 && Math.abs(y) < 1 },
    'turned box': {
      def: { kind: 'box', width: 2, height: 2, angle: Math.PI / 4 },
      inside: (x, y) => Math.abs(x) + Math.abs(y) < Math.SQRT2,
    },
    circle: { def: { kind: 'circle', radius: 1.5 }, inside: (x, y) => Math.hypot(x, y) < 1.5 },
    'circle beside its node': {
      def: { kind: 'circle', radius: 1, offset: [0.5, -0.5] },
      inside: (x, y) => Math.hypot(x - 0.5, y + 0.5) < 1,
    },
    capsule: {
      def: { kind: 'capsule', radius: 0.75, height: 3 },
      inside: (x, y) => Math.hypot(x, Math.max(Math.abs(y) - 0.75, 0)) < 0.75,
    },
    polygon: { def: { kind: 'polygon', points: [[-1.5, 1], [0, -1.5], [1.5, 1]] }, inside: (x, y) => y < 1 && y > Math.abs(x) * (5 / 3) - 1.5 },
    'polygon with a dent': {
      def: { kind: 'polygon', points: [[-1.5, -1.5], [0.5, -1.5], [0.5, 0], [1.5, 0], [1.5, 1.5], [-1.5, 1.5]] },
      inside: (x, y) => Math.abs(x) < 1.5 && Math.abs(y) < 1.5 && (x < 0.5 || y > 0),
    },
    'closed chain': {
      def: { kind: 'chain', loop: true, points: [[-1.5, -1], [1.5, -1], [1.5, 1], [-1.5, 1]] },
      inside: (x, y) => Math.abs(x) < 1.5 && Math.abs(y) < 1,
    },
  };

  test.each(Object.entries(shapes))('of a %s, wherever the lamp is', async (_kind, { def, inside }) => {
    const { game, renderer } = await startTestGame({
      nodes: [
        { name: 'Thing', body: { type: 'static', shapes: [def] }, occluder: {} },
        { name: 'Lamp', light: { radius: 9, shadows: true } },
      ],
      platform: { createPhysicsWorld },
    });
    Lighting.enabled = true;
    for (const lamp of LAMPS) {
      game.scene.find('Lamp')!.position.set(...lamp);
      game.advance(1 / 60);
      expect(wrongPlaces(renderer.lastPicture!.views[0]!.light!, inside, lamp)).toEqual([]);
    }
  });

  test('leave no hairlines, neither with a lamp nor with the sun', async () => {
    const { game, renderer } = await startTestGame({
      nodes: [
        ...Object.values(shapes).map(({ def }, index): NodeDef => (
          { name: `Thing ${index}`, position: [(index % 4) * 4 - 6, Math.floor(index / 4) * 5 - 2.5], rotation: index, body: { type: 'static', shapes: [def] }, occluder: {} })),
        { name: 'Lamp', light: { radius: 14, shadows: true } },
        { name: 'Sun', light: { kind: 'directional', shadows: true } },
      ],
      platform: { createPhysicsWorld },
    });
    Lighting.enabled = true;
    const found = new Set<string>();
    for (let look = 0; look < 40; look++) {
      game.scene.find('Lamp')!.position.set(Math.cos(look) * look * 0.3, Math.sin(look) * look * 0.2);
      game.scene.find('Sun')!.rotation = look * 0.7;
      game.advance(1 / 60);
      for (const each of hairlines(renderer.lastPicture!.views[0]!.light!)) found.add(`${look}: ${each}`);
    }
    expect([...found]).toEqual([]);
  });
});

describe('shadows of pictures', () => {
  /** For images of 64 x 64 pixels: whether there is something to see, from 0 to 1. */
  const pictures: Record<string, Inside> = {
    'disc.png': (u, v) => Math.hypot(u - 0.5, v - 0.5) < 0.5,
    'ring.png': (u, v) => Math.hypot(u - 0.5, v - 0.5) < 0.5 && Math.hypot(u - 0.5, v - 0.5) > 0.3,
    'boot.png': (u, v) => u < 0.4 || v > 0.6,
    'both.png': (u, v) => (u < 0.5 ? pictures['disc.png']!(u * 2, v) : pictures['boot.png']!(u * 2 - 1, v)),
    'full.png': () => true,
    'empty.png': () => false,
  };
  const SIZE = 64;

  /** Images that say only by their name what is in them, and a canvas that shows it. */
  const platform = (): Partial<Platform> => ({
    decodeImage: async (blob) => ({ name: await blob.text(), width: SIZE, height: SIZE, close() {} }) as unknown as ImageBitmap,
    createCanvas: () => {
      let isSeen: Inside;
      const context = {
        drawImage: (image: { name: string }) => { isSeen = pictures[image.name]!; },
        getImageData: (_x: number, _y: number, width: number, height: number) => ({
          data: Uint8Array.from({ length: width * height * 4 }, (_, at) => {
            const pixel = at >> 2;
            return at % 4 === 3 && isSeen(((pixel % width) + 0.5) / width, (Math.floor(pixel / width) + 0.5) / height) ? 255 : 0;
          }),
        }),
      };
      return { width: 1, height: 1, getContext: () => context as unknown as OffscreenCanvasRenderingContext2D };
    },
  });

  async function shine(thing: Partial<NodeDef>) {
    const result = await startTestGame({
      nodes: [{ name: 'Thing', ...thing }, { name: 'Lamp', light: { radius: 9, shadows: true } }],
      files: Object.fromEntries(Object.keys(pictures).map((name) => [name, name])),
      platform: { ...platform(), createPhysicsWorld },
    });
    Lighting.enabled = true;
    const look = (): LightDraw => {
      result.game.advance(1 / 60);
      return result.renderer.lastPicture!.views[0]!.light!;
    };
    /** Looks with the lamp at several places. `inside` is what the picture is in the world. */
    const check = (inside: Inside): void => {
      for (const lamp of LAMPS) {
        result.game.scene.find('Lamp')!.position.set(...lamp);
        expect(wrongPlaces(look(), inside, lamp)).toEqual([]);
      }
    };
    return { ...result, look, check };
  }
  /** An image that is 3 m wide around the origin, or placed another way. */
  const placed = (name: string, change: (x: number, y: number) => readonly [number, number] = (x, y) => [x, y]): Inside => (x, y) => {
    const [px, py] = change(x, y);
    const [u, v] = [px / 3 + 0.5, py / 3 + 0.5];
    return u > 0 && u < 1 && v > 0 && v < 1 && pictures[name]!(u, v);
  };
  const size = [3, 3] as const;

  test.each(['disc.png', 'ring.png', 'boot.png', 'full.png', 'empty.png'])('have the outline of %s', async (texture) => {
    const { check } = await shine({ sprite: { texture, size }, occluder: {} });
    check(placed(texture));
  });

  test('follow a picture that is mirrored, turned, scaled and moved from its middle', async () => {
    const { check, game } = await shine({ sprite: { texture: 'boot.png', size, flipX: true }, occluder: {} });
    const thing = game.scene.find('Thing')!;
    check(placed('boot.png', (x, y) => [-x, y]));
    thing.sprite.flipY = true;
    check(placed('boot.png', (x, y) => [-x, -y]));
    [thing.sprite.flipX, thing.sprite.flipY] = [false, false];
    thing.rotation = Math.PI / 2;
    check(placed('boot.png', (x, y) => [y, -x]));
    thing.rotation = 0;
    thing.scale.set(-1, 0.5);
    check(placed('boot.png', (x, y) => [-x, y * 2]));
    thing.scale.set(1, 1);
    thing.sprite.anchor.x = 0.2;
    check(placed('boot.png', (x, y) => [x - 0.9, y]));
  });

  test('change along with the part of the image and with the image', async () => {
    const { check, game } = await shine({ sprite: { texture: 'both.png', size, frame: { x: 0, y: 0, width: 32, height: 64 } }, occluder: {} });
    check(placed('disc.png'));
    const { sprite } = game.scene.find('Thing')!;
    sprite.frame = { x: 32, y: 0, width: 32, height: 64 };
    check(placed('boot.png'));
    await Assets.load(['ring.png']);
    sprite.frame = null;
    sprite.texture = Assets.texture('ring.png');
    game.advance(1 / 60);
    // It wasn't known before that this image would need an outline.
    await new Promise((resolve) => setTimeout(resolve, 10));
    check(placed('ring.png'));
  });

  test('go around an image that is repeated', async () => {
    const { check, game } = await shine({ sprite: { texture: 'full.png', size, fit: 'tile' }, occluder: {} });
    check(placed('full.png'));
    const { sprite } = game.scene.find('Thing')!;
    await Assets.load(['boot.png']);
    sprite.texture = Assets.texture('boot.png');
    game.advance(1 / 60);
    await new Promise((resolve) => setTimeout(resolve, 10));
    // It is 2 m wide in the test's project, so it begins again after that.
    check((x, y) => Math.abs(x) < 1.5 && Math.abs(y) < 1.5 && pictures['boot.png']!(((x + 1.5) % 2) / 2, ((y + 1.5) % 2) / 2));
  });

  test('are there from the first picture on, and load no image twice', async () => {
    const { requests, renderer } = await shine({ sprite: { texture: 'disc.png', size }, occluder: {} });
    expect(renderer.lastPicture).not.toBeNull();
    expect(requests.filter((url) => url.endsWith('disc.png'))).toHaveLength(1);
  });

  test('come soon after a script has added the occluder', async () => {
    const { check, game, look, requests, errors } = await shine({ sprite: { texture: 'disc.png', size } });
    game.scene.find('Thing')!.addComponent('occluder', {});
    expect(isLit(look(), 2.95, 2.95)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 10));
    check(placed('disc.png'));
    expect(requests.filter((url) => url.endsWith('disc.png'))).toHaveLength(2);
    expect(errors).toEqual([]);
  });

  test('give way to the shape of a body, unless it is only a trigger', async () => {
    const sprite = { texture: 'boot.png', size } as const;
    const shape = { kind: 'box', width: 1, height: 1 } as const;
    const solid = await shine({ sprite, body: { type: 'static', shapes: [shape] }, occluder: {} });
    solid.check((x, y) => Math.abs(x) < 0.5 && Math.abs(y) < 0.5);
    const trigger = await shine({ sprite, body: { type: 'static', shapes: [{ ...shape, trigger: true }] }, occluder: {} });
    trigger.check(placed('boot.png'));
  });
});
