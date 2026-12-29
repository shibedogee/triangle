import { describe, expect, test } from 'vitest';
import { createPhysicsWorld } from './real-physics.ts';
import type { MeshDraw } from '../../src/render/types.ts';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import type { TilemapFile, TilesetFile } from '../../src/runtime/files/tile-files.ts';
import type { TilemapDef } from '../../src/runtime/tilemap.ts';
import { joinOutlines } from '../../src/runtime/tile-outlines.ts';
import { STEP, startTestGame } from './fakes.ts';

const tileset: TilesetFile = {
  format: 1,
  image: 'tiles.png',
  grid: { width: 32, height: 32 },
  tiles: {
    0: { solid: true, properties: { sound: 'stone' } },
    1: { oneWay: true },
    // A slope that goes up to the right.
    2: { solid: true, outline: [[0, 32], [32, 0], [32, 32]] },
    3: { animation: { frames: [3, 4, 5], fps: 10 } },
  },
};

async function start(tilemap: TilemapDef, files: Record<string, object> = {}, more: NodeDef[] = [], node: Partial<NodeDef> = {}) {
  const result = await startTestGame({
    nodes: [{ name: 'Map', tilemap, ...node }, ...more],
    images: { 'maps/tiles.png': [128, 64], 'normals/tiles_n.png': [64, 32] },
    files: Object.fromEntries(
      Object.entries({ 'maps/tiles.tileset': tileset, ...files }).map(([path, file]) => [path, JSON.stringify(file)]),
    ),
    platform: { createPhysicsWorld },
  });
  const map = result.game.scene.find('Map')!;
  const run = (steps: number) => {
    for (let i = 0; i < steps; i++) result.game.advance(STEP);
  };
  const draws = () => result.renderer.lastPicture!.views[0]!.items.filter((item): item is MeshDraw => 'mesh' in item);
  return { ...result, map, tilemap: map.tilemap, run, draws };
}

const script = { tileset: 'maps/tiles.tileset' };

describe('a tilemap', () => {
  test('holds tiles in any direction', async () => {
    const { tilemap } = await start(script);
    const changes: unknown[] = [];
    tilemap.onChange((column, row, tile) => changes.push([column, row, tile?.id ?? null]));
    expect(tilemap.tileSize).toEqual({ x: 1, y: 1 });
    expect(tilemap.area).toEqual({ x: 0, y: 0, width: 0, height: 0 });
    tilemap.set(-40, 3, 0);
    tilemap.set(2, -1, 7);
    tilemap.set(2, -1, 7);
    expect(tilemap.get(-40, 3)).toEqual({ id: 0, solid: true, oneWay: false, terrain: null, properties: { sound: 'stone' } });
    expect(tilemap.get(2, -1)).toMatchObject({ id: 7, solid: false, properties: {} });
    expect(tilemap.get(0, 0)).toBeNull();
    expect(tilemap.area).toEqual({ x: -40, y: -1, width: 43, height: 5 });
    tilemap.fill({ x: 0, y: 0, width: 2, height: 2 }, 5);
    const cells: string[] = [];
    tilemap.forEach(({ id }, column, row) => cells.push(`${column},${row}: ${id}`));
    expect(cells.sort()).toEqual(['-40,3: 0', '0,0: 5', '0,1: 5', '1,0: 5', '1,1: 5', '2,-1: 7']);
    expect(changes).toHaveLength(6);
    tilemap.clear();
    expect(changes.at(-1)).toEqual([expect.any(Number), expect.any(Number), null]);
    expect(tilemap.bounds).toBeNull();
    expect(() => tilemap.set(0, 0, 8)).toThrow('There is no tile 8. The tileset has the tiles 0 to 7');
    expect(() => tilemap.set(0.5, 0, 1)).toThrow('A cell needs whole numbers, not (0.5, 0)');
  });

  test('reads its file and knows places in the world', async () => {
    const file: TilemapFile = {
      format: 1,
      tileset: 'tiles.tileset',
      tileSize: [2, 1],
      chunks: [{ column: -1, row: 5, width: 2, cells: [1, 0, 0, 6] }],
    };
    const { tilemap, map, draws, run } = await start({ map: 'maps/level.tilemap' }, { 'maps/level.tilemap': file }, [], {
      position: [10, 0],
      rotation: Math.PI / 2,
    });
    expect([tilemap.get(-1, 5)?.id, tilemap.get(0, 6)?.id, tilemap.get(0, 5)]).toEqual([0, 5, null]);
    expect(tilemap.bounds).toEqual({ x: -2, y: 5, width: 4, height: 2 });
    // Turned by a quarter: down in the map is left in the world.
    expect(tilemap.centerOf(0, 6)).toEqual({ x: expect.closeTo(3.5), y: expect.closeTo(1) });
    expect(tilemap.cellAt(3.5, 1)).toEqual({ column: 0, row: 6 });
    map.position.set(0, 0);
    map.rotation = 0;
    run(1);
    // One mesh for each part of 32 x 32 cells.
    const [left, right] = draws().map(({ mesh }) => mesh);
    expect([left!.vertexCount, right!.vertexCount]).toEqual([4, 4]);
    expect([...left!.positions.slice(0, 6)]).toEqual([-2, 5, 0, 5, 0, 6]);
    expect([...right!.uvs.slice(0, 4)]).toEqual([0.25, 0.5, 0.5, 0.5]);
  });

  test('mirrors and turns tiles', async () => {
    const { tilemap, draws, run } = await start(script);
    const corner = () => {
      run(1);
      const { positions } = draws()[0]!.mesh;
      // Where the upper left corner of the picture is, and its upper right one.
      return [positions[0], positions[1], positions[2], positions[3]];
    };
    tilemap.set(0, 0, 5);
    expect(corner()).toEqual([0, 0, 1, 0]);
    tilemap.set(0, 0, 5, { flipX: true });
    expect(corner()).toEqual([1, 0, 0, 0]);
    tilemap.set(0, 0, 5, { turns: 1 });
    expect(corner()).toEqual([1, 0, 1, 1]);
    tilemap.set(0, 0, 5, { turns: 2 });
    expect(corner()).toEqual([1, 1, 0, 1]);
    tilemap.set(0, 0, 5, { flipY: true, turns: 3 });
    expect(corner()).toEqual([1, 1, 1, 0]);
  });

  test('shows moving tiles, and only builds what the camera sees', async () => {
    const { tilemap, draws, run } = await start(script);
    tilemap.set(0, 0, 3);
    tilemap.set(1000, 0, 5);
    run(1);
    expect(draws()).toHaveLength(1);
    const { uvs, version } = draws()[0]!.mesh;
    expect([uvs[0], uvs[1]]).toEqual([0.75, 0]);
    run(3);
    expect(draws()[0]!.mesh.version).toBe(version);
    run(3);
    expect([draws()[0]!.mesh.uvs[0], draws()[0]!.mesh.uvs[1]]).toEqual([0, 0.5]);
  });
});

describe('loose tiles', () => {
  test('lie above the grid in their order, mirrored, turned and partly clear', async () => {
    const file: TilemapFile = {
      format: 1,
      tileset: 'tiles.tileset',
      chunks: [{ column: 0, row: 0, width: 1, cells: [1] }],
      // The second is mirrored left to right, and the third is a turned one that moves.
      loose: [[1, 8, 0], [0x80000000 + 2, 40, -16, 0.5], [0xa0000000 + 4, 0, 64]],
    };
    const { tilemap, draws, run } = await start({ map: 'maps/level.tilemap', collides: false }, { 'maps/level.tilemap': file });
    run(1);
    const [grid, loose] = draws().map(({ mesh }) => mesh);
    expect([grid!.vertexCount, loose!.vertexCount]).toEqual([4, 12]);
    const corners = (tile: number) => Array.from({ length: 4 }, (_, i) => [...loose!.positions.slice(8 * tile + 2 * i, 8 * tile + 2 * i + 2)]);
    expect(corners(0)).toEqual([[0.25, 0], [1.25, 0], [1.25, 1], [0.25, 1]]);
    expect(corners(1)).toEqual([[2.25, -0.5], [1.25, -0.5], [1.25, 0.5], [2.25, 0.5]]);
    expect(corners(2)).toEqual([[1, 2], [1, 3], [0, 3], [0, 2]]);
    expect([loose!.colors![0], loose!.colors![4]]).toEqual([0xffffffff, 0x80ffffff]);
    expect(loose!.uvs[16]).toBe(3 / 4);
    const { version } = loose!;
    run(1);
    expect(loose!.version).toBe(version);
    // The fourth tile of the image, and then the fifth, which is in the second row.
    run(6);
    expect([loose!.version, loose!.uvs[16]]).toEqual([version + 1, 0]);
    expect(tilemap.bounds).toEqual({ x: 0, y: -0.5, width: 2.25, height: 3.5 });
    expect(tilemap.area).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    tilemap.alpha = 0;
    run(1);
    expect(draws()).toHaveLength(0);
    tilemap.alpha = 1;
    tilemap.clear();
    run(1);
    expect(draws()).toHaveLength(0);
  });

  test('say what is wrong with them', async () => {
    const file = { format: 1, tileset: 'tiles.tileset', chunks: [], loose: [[1, 2]] };
    await expect(start({ map: 'maps/level.tilemap' }, { 'maps/level.tilemap': file })).rejects.toThrow('loose[0] must be [cell, x, y] or [cell, x, y, alpha]');
  });
});

describe('solid tiles', () => {
  const ball: NodeDef = { name: 'Ball', position: [1.5, 0], body: { shapes: [{ kind: 'circle', radius: 0.4, friction: 0 }] } };

  test('carry bodies, and let them fall when they are gone', async () => {
    const { tilemap, game, run } = await start(script, {}, [ball]);
    const { position, body } = game.scene.find('Ball')!;
    tilemap.fill({ x: 0, y: 3, width: 4, height: 2 }, 0);
    run(90);
    expect(position.y).toBeCloseTo(2.6, 1);
    expect(body.touching.map(({ name }) => name)).toEqual(['Map']);
    tilemap.set(1, 3, null);
    run(60);
    expect(position.y).toBeCloseTo(3.6, 1);
    tilemap.clear();
    run(30);
    expect(position.y).toBeGreaterThan(4);
  });

  test('have no seams, also between the parts of a large map', async () => {
    const { tilemap, game, run } = await start(script, {}, [ball]);
    const { position, body } = game.scene.find('Ball')!;
    tilemap.fill({ x: 0, y: 3, width: 100, height: 40 }, 0);
    position.set(1, 2.6);
    let highest = Infinity;
    for (let i = 0; i < 300; i++) {
      body.velocity.x = 15;
      run(1);
      highest = Math.min(highest, position.y);
    }
    expect(position.x).toBeGreaterThan(70);
    expect(highest).toBeGreaterThan(2.58);
  });

  test('can be slopes and one-way platforms', async () => {
    const { tilemap, game, run } = await start(script, {}, [ball]);
    const { position, body } = game.scene.find('Ball')!;
    tilemap.fill({ x: 0, y: 3, width: 3, height: 1 }, 0);
    tilemap.set(3, 2, 2);
    tilemap.fill({ x: 4, y: 2, width: 6, height: 1 }, 0);
    position.set(1, 2.6);
    for (let i = 0; i < 90; i++) {
      body.velocity.x = 4;
      run(1);
    }
    expect(position.y).toBeCloseTo(1.6, 1);
    expect(position.x).toBeGreaterThan(5);

    tilemap.clear();
    tilemap.fill({ x: 0, y: 3, width: 8, height: 1 }, 1);
    position.set(3.5, 5);
    body.velocity.x = 0;
    body.velocity.y = -9;
    run(120);
    expect(position.y).toBeCloseTo(2.6, 1);
  });

  test('move with a body of their node, and can be left out', async () => {
    const { tilemap, map, run } = await start(script, {}, [], { body: { type: 'kinematic', shapes: [] } });
    tilemap.set(0, 0, 0);
    map.body.velocity.x = 6;
    run(60);
    expect(map.position.x).toBeCloseTo(6);
    expect(map.body.bounds).toMatchObject({ x: expect.closeTo(6, 1), width: expect.closeTo(1, 1) });
    const { map: plain } = await start({ ...script, collides: false });
    expect(plain.has('body')).toBe(false);
  });

  test('are given a body when a script adds the map', async () => {
    const { game, run } = await start(script, {}, [ball, { name: 'Other' }]);
    const added = game.scene.find('Other')!.addComponent('tilemap', script);
    added.fill({ x: 0, y: 3, width: 4, height: 1 }, 0);
    run(90);
    expect(game.scene.find('Ball')!.position.y).toBeCloseTo(2.6, 1);
  });

  test('are joined into outlines', () => {
    const tile = (x: number, y: number) => [{ x, y }, { x: x + 1, y }, { x: x + 1, y: y + 1 }, { x, y: y + 1 }];
    const sizes = (tiles: [number, number][], around: [number, number][] = []) =>
      joinOutlines(tiles.map(([x, y]) => tile(x, y)), around.map(([x, y]) => tile(x, y)))
        .map(({ points, loop }) => `${points.length}${loop ? ' closed' : ''}`)
        .sort();
    expect(sizes([[0, 0], [1, 0], [2, 0]])).toEqual(['4 closed']);
    expect(sizes([[0, 0], [1, 0], [1, 1]])).toEqual(['6 closed']);
    // Two that touch at a corner stay apart, and a hole has its own outline.
    expect(sizes([[0, 0], [1, 1]])).toEqual(['4 closed', '4 closed']);
    expect(sizes([[0, 0], [1, 0], [2, 0], [0, 1], [2, 1], [0, 2], [1, 2], [2, 2]])).toEqual(['4 closed', '4 closed']);
    expect(sizes([[0, 0]], [[1, 0]])).toEqual(['4']);
    expect(sizes([[0, 0]], [[1, 0], [-1, 0]])).toEqual(['2', '2']);
  });
});

describe('grids', () => {
  test('can be isometric', async () => {
    const { tilemap } = await start({ ...script, shape: 'isometric', tileSize: [2, 1] });
    expect(tilemap.centerOf(0, 0)).toEqual({ x: 0, y: 0.5 });
    expect(tilemap.centerOf(1, 0)).toEqual({ x: 1, y: 1 });
    expect(tilemap.centerOf(0, 1)).toEqual({ x: -1, y: 1 });
    for (const [column, row] of [[0, 0], [3, 1], [-2, 5]] as const) {
      const { x, y } = tilemap.centerOf(column, row);
      expect(tilemap.cellAt(x + 0.4, y + 0.2)).toEqual({ column, row });
      expect(tilemap.cellAt(x - 0.4, y - 0.2)).toEqual({ column, row });
    }
  });

  test('can be hexagonal', async () => {
    const { tilemap } = await start({ ...script, shape: 'hexagonal', tileSize: [1, 1.2] });
    expect(tilemap.centerOf(0, 1)).toEqual({ x: 1, y: expect.closeTo(1.5) });
    for (const [column, row] of [[0, 0], [3, 1], [-2, -5]] as const) {
      const { x, y } = tilemap.centerOf(column, row);
      expect(tilemap.cellAt(x + 0.3, y + 0.2)).toEqual({ column, row });
      const around = tilemap.neighbors(column, row);
      expect(around).toHaveLength(6);
      for (const next of around) {
        const place = tilemap.centerOf(next.column, next.row);
        expect(Math.hypot(place.x - x, place.y - y)).toBeLessThan(1.05);
      }
    }
    expect((await start(script)).tilemap.neighbors(1, 1)).toEqual([
      { column: 2, row: 1 },
      { column: 1, row: 2 },
      { column: 0, row: 1 },
      { column: 1, row: 0 },
    ]);
  });
});

test('terrains pick the tiles that fit', async () => {
  const sides = ['top', 'right', 'bottom', 'left'] as const;
  // Tile n joins the sides whose bits are set in n, up to 7: never to the left.
  const tiles = Object.fromEntries(
    Array.from({ length: 8 }, (_, id) => [id, { terrain: 'grass', joins: sides.filter((_, bit) => (id >> bit) & 1) }]),
  );
  const { tilemap } = await start(script, { 'maps/tiles.tileset': { ...tileset, tiles } });
  const ids = (cells: [number, number][]) => cells.map(([column, row]) => tilemap.get(column, row)?.id ?? null);
  tilemap.paint([{ column: 0, row: 0 }, { column: 0, row: 1 }, { column: 1, row: 1 }], 'grass');
  // The last one would need a tile that joins to the left, so it gets the most similar one.
  expect(ids([[0, 0], [0, 1], [1, 1]])).toEqual([4, 3, 0]);
  tilemap.paint([{ column: 0, row: 2 }], 'grass');
  expect(ids([[0, 1], [0, 2]])).toEqual([7, 1]);
  tilemap.paint([{ column: 0, row: 1 }], null);
  expect(ids([[0, 0], [0, 1], [0, 2]])).toEqual([0, null, 0]);
  expect(() => tilemap.paint([], 'sand')).toThrow('There is no terrain "sand" in the tileset. Its terrains are: grass');
});

test('a tileset names its normal map, which goes to the renderer', async () => {
  const withMap = await start(script, { 'maps/tiles.tileset': { ...tileset, normalMap: '../normals/tiles_n.png' } });
  withMap.tilemap.set(0, 0, 0);
  withMap.run(1);
  expect(withMap.draws().map(({ normalMap }) => normalMap)).toEqual([expect.objectContaining({ width: 64, height: 32 })]);
  const without = await start(script);
  without.tilemap.set(0, 0, 0);
  without.run(1);
  expect(without.draws().map(({ normalMap }) => normalMap)).toEqual([null]);
  await expect(start(script, { 'maps/tiles.tileset': { ...tileset, normalMap: 5 } })).rejects.toThrow('maps/tiles.tileset: normalMap must be a text');
  await expect(start(script, { 'maps/tiles.tileset': { ...tileset, normalMap: 'gone.png' } })).rejects.toThrow('maps/gone.png');
});

describe('maps from Tiled', () => {
  const map = {
    type: 'map',
    tiledversion: '1.11',
    orientation: 'orthogonal',
    tilewidth: 32,
    tileheight: 32,
    tilesets: [
      { firstgid: 1, source: 'tiles.tsj' },
      { firstgid: 9, image: 'more.png', tilewidth: 32, tileheight: 64, tiles: [{ id: 0, animation: [{ tileid: 1, duration: 200 }] }] },
    ],
    layers: [
      { type: 'objectgroup', name: 'Things' },
      { type: 'tilelayer', name: 'Ground', width: 2, data: [1, 2, 0, 10] },
      { type: 'group', name: 'More', layers: [{ type: 'tilelayer', name: 'Sky', chunks: [{ x: -16, y: 0, width: 1, data: 'AwAAgA==' }] }] },
    ],
  };
  const set = {
    type: 'tileset',
    image: 'tiles.png',
    tilewidth: 32,
    tileheight: 32,
    tiles: [
      { id: 0, properties: [{ name: 'solid', type: 'bool', value: true }, { name: 'cost', type: 'int', value: 3 }] },
      { id: 1, objectgroup: { objects: [{ x: 0, y: 16, width: 32, height: 16 }] } },
    ],
    wangsets: [{ type: 'edge', colors: [{ name: 'Road' }], wangtiles: [{ tileid: 2, wangid: [1, 0, 1, 0, 0, 0, 0, 0] }] }],
  };
  const files = { 'maps/level.tmj': map, 'maps/tiles.tsj': set };
  const startMap = async (tilemap: TilemapDef, changes: object = {}) => {
    const result = await startTestGame({
      nodes: [{ name: 'Map', tilemap }],
      images: { 'maps/tiles.png': [128, 64], 'maps/more.png': [64, 64] },
      files: Object.fromEntries(Object.entries({ ...files, 'maps/level.tmj': { ...map, ...changes } }).map(([path, file]) => [path, JSON.stringify(file)])),
      platform: { createPhysicsWorld },
    });
    const { tilemap: loaded, body } = result.game.scene.find('Map')!;
    return { ...result, tilemap: loaded, body };
  };

  test('are read with their tilesets', async () => {
    const { tilemap, body, game, renderer } = await startMap({ map: 'maps/level.tmj' });
    expect(tilemap.get(0, 0)).toMatchObject({ id: 0, solid: true, properties: { cost: 3 } });
    expect([tilemap.get(1, 0)?.id, tilemap.get(0, 1), tilemap.get(1, 1)?.id]).toEqual([1, null, 9]);
    // The lower half of the second tile is solid.
    expect(body.shapes).toHaveLength(2);
    game.advance(STEP);
    const meshes = renderer.lastPicture!.views[0]!.items as readonly MeshDraw[];
    expect(meshes.map(({ mesh }) => mesh.vertexCount)).toEqual([8, 4]);
    // A tile that is higher than its cell stands on the ground of it.
    expect(meshes[1]!.mesh).toMatchObject({ minX: 1, minY: 0, maxX: 2, maxY: 2 });
  });

  test('have the normal maps that a property of the tileset names', async () => {
    const properties = [{ name: 'normalMap', type: 'file', value: 'tiles.png' }];
    // In a file of its own, and in the map.
    const { game, renderer } = await startMap({ map: 'maps/level.tmj' }, { tilesets: [map.tilesets[0], { ...map.tilesets[1], properties }] });
    game.advance(STEP);
    const meshes = renderer.lastPicture!.views[0]!.items as readonly MeshDraw[];
    expect(meshes.map(({ normalMap }) => normalMap)).toEqual([null, expect.objectContaining({ width: 128, height: 64 })]);
  });

  test('have layers', async () => {
    const { tilemap } = await startMap({ map: 'maps/level.tmj', layer: 'Sky' });
    expect(tilemap.get(-16, 0)).toMatchObject({ id: 2, terrain: 'Road' });
    await expect(startMap({ map: 'maps/level.tmj', layer: 'Sea' })).rejects.toThrow(
      'maps/level.tmj: has no layer "Sea". Its layers of tiles are: Ground, Sky',
    );
  });

  test('that can not be shown say why', async () => {
    await expect(startMap({ map: 'maps/level.tmj' }, { orientation: 'staggered' })).rejects.toThrow('has the orientation "staggered"');
    await expect(startMap({})).rejects.toThrow('nodes[0].tilemap needs a "map" or a "tileset"');
  });
});
