import { kindOf, readFile, type NodeDef, type SceneFile, type TilemapFile, type TilesetFile } from 'triangle/files';
import { describe, expect, it } from 'vitest';
import { gridValues, importLdtk, missingFiles, type LdtkOptions, type Solidity } from '../src/index.ts';
import { sample, samplePicture } from './ldtk-sample.ts';

const encode = (value: unknown): Uint8Array<ArrayBuffer> => new TextEncoder().encode(JSON.stringify(value));

/** `old` is what the project has, and `solid` what each value of the walls is. */
async function run(ldtk: object = sample(), { old = {}, solid, given }: { old?: Record<string, object | Uint8Array>; solid?: Record<number, Solidity>; given?: Record<string, Uint8Array<ArrayBuffer>> } = {}) {
  const beside = given ?? { 'art/cave.png': await samplePicture() };
  const options: LdtkOptions = {
    name: 'cave', pixelsPerMeter: 32, display: { width: 1280, height: 720 },
    find: (path) => beside[path] ?? null,
    paths: Object.keys(old),
    read: (path) => { const file = old[path]; return file === undefined ? null : file instanceof Uint8Array ? file : encode(file); },
    ...(solid && { solidityOf: ({ value }) => solid[value]! }),
  };
  const imported = await importLdtk(encode(ldtk), options);
  // The engine has to accept all of it, and nothing that a file names may be missing.
  for (const [path, content] of imported.files) {
    const kind = kindOf(path);
    if (content instanceof Uint8Array || (kind !== 'json' && kind !== 'prefab' && kind !== 'scene' && kind !== 'sheet')) continue;
    for (const need of readFile(path, kind, JSON.stringify(content)).needs.keys()) if (!old[need]) expect([...imported.files.keys()]).toContain(need);
  }
  const file = <T>(path: string): T => imported.files.get(path) as T;
  const nodes = (name: string): Record<string, NodeDef> => Object.fromEntries(file<{ node: NodeDef }>(`prefabs/cave/${name}.prefab`).node.children!.map((child) => [child.name, child]));
  return { ...imported, options, file, nodes };
}

describe('importLdtk', () => {
  it('makes a prefab of each level, and a scene where they are in their places', async () => {
    const { main, files, file, notes, tips } = await run();
    expect(main).toBe('scenes/cave.scene');
    expect([...files.keys()].sort()).toEqual([
      'prefabs/cave/Next.prefab', 'prefabs/cave/Start.prefab', 'scenes/cave.scene', 'sprites/cave.png', 'tiles/cave/Cave.tileset',
      'tiles/cave/Start-Front.tilemap', 'tiles/cave/Start-Hills.tilemap', 'tiles/cave/Start-Walls-values.tilemap', 'tiles/cave/Start-Walls.tilemap',
      'tiles/cave/Walls-values.png', 'tiles/cave/Walls-values.tileset', 'tiles/cave/white.png',
    ]);
    expect(file<SceneFile>(main)).toEqual({
      format: 1, name: 'cave',
      nodes: [
        // It follows the player, and shows whole pixels.
        { name: 'MainCamera', position: [0.75, 1.5], camera: { zoom: 10, follow: 'Start/Things/Player', limits: { x: 0, y: 0, width: 8, height: 2 } } },
        { name: 'Start', prefab: 'prefabs/cave/Start.prefab' },
        { name: 'Next', prefab: 'prefabs/cave/Next.prefab', position: [4, 0] },
      ],
    });
    expect(notes).toEqual(['Pictures from the icons that come with LDtk are left out.']);
    expect(tips![0]).toContain('such as Player');
  });

  it('puts layers before and behind the entities, with what is left to say about each', async () => {
    const { file, nodes } = await run();
    const start = nodes('Start');
    expect(Object.values(start).map(({ name, z = 0 }) => [name, z])).toEqual([['Color', -3], ['Hills', -2], ['Walls', -1], ['Things', 0], ['Front', 1]]);
    expect(start.Color!.sprite).toEqual({ texture: 'tiles/cave/white.png', tint: '#204060', size: [4, 2], anchor: [0, 0] });
    expect(start.Front!.position).toEqual([0.25, 0]);
    // LDtk makes a layer that moves half as fast half as large.
    expect(start.Hills).toMatchObject({ scale: [0.5, 0.5], position: [0, 0], parallax: { factor: [0.5, 0.75] } });
    expect(file<{ node: NodeDef }>('prefabs/cave/Start.prefab').node.properties).toEqual({ music: 'calm' });
  });

  it('keeps tiles that lie on others or beside the grid, in their order', async () => {
    const { file, nodes } = await run();
    const { tileset, chunks, loose } = file<TilemapFile>('tiles/cave/Start-Walls.tilemap');
    expect(tileset).toBe('Cave.tileset');
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.cells.slice(48, 58)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 0, 0]);
    expect(loose).toEqual([[0x40000002, 0, 48], [2, 20, 42], [1, 32, 0, 0.5]]);
    expect(nodes('Start').Walls!.children).toEqual([{ name: 'Tiles', tilemap: { map: 'tiles/cave/Start-Walls.tilemap', collides: false } }]);
    expect(file<TilemapFile>('tiles/cave/Start-Front.tilemap').chunks[0]!.cells[1]).toBe(0x80000002);
    expect(file<TilesetFile>('tiles/cave/Cave.tileset')).toEqual({
      format: 1, image: '../../sprites/cave.png', grid: { width: 16, height: 16 },
      tiles: { 0: { properties: { Wet: true } }, 1: { properties: { Wet: true, data: 'soft' } } },
    });
  });

  it('starts the grid where most tiles are', async () => {
    const ldtk = sample();
    (ldtk.levels[0]!.layerInstances![0] as { gridTiles: object[] }).gridTiles = [[4, 6], [20, 6], [0, 0]].map((px) => ({ px, src: [0, 0], f: 0 }));
    const { file, nodes } = await run(ldtk);
    const { chunks, loose } = file<TilemapFile>('tiles/cave/Start-Front.tilemap');
    expect(chunks[0]!.cells.slice(0, 3)).toEqual([1, 1, 0]);
    expect(loose).toEqual([[1, -4, -6]]);
    expect(nodes('Start').Front!.position).toEqual([12 / 32, 6 / 32]);
  });

  it('makes a map of the values, which bodies collide with', async () => {
    const { file, nodes, options } = await run();
    expect(gridValues(encode(sample()), options).map(({ name, solidity }) => [name, solidity])).toEqual([['stone', 'solid'], ['ledge', 'solid']]);
    expect(nodes('Start').Walls!.tilemap).toEqual({ map: 'tiles/cave/Start-Walls-values.tilemap', alpha: 0 });
    const { chunks } = file<TilemapFile>('tiles/cave/Start-Walls-values.tilemap');
    expect([chunks[0]!.cells[16 + 1], chunks[0]!.cells[48], chunks[0]!.cells[0]]).toEqual([2, 1, 0]);
    const chosen = await run(sample(), { solid: { 1: 'solid', 3: 'oneWay' } });
    expect(chosen.file<TilesetFile>('tiles/cave/Walls-values.tileset').tiles).toEqual({
      0: { solid: true, properties: { value: 1, name: 'stone' } }, 1: { oneWay: true, properties: { value: 3, name: 'ledge' } },
    });
    const open = await run(sample(), { solid: { 1: 'open', 3: 'open' } });
    expect(open.nodes('Start').Walls!.tilemap).toMatchObject({ collides: false });
  });

  it('makes nodes of entities, with their fields as values for scripts', async () => {
    const { nodes } = await run();
    const [player, lift] = nodes('Start').Things!.children!;
    expect(player).toEqual({
      name: 'Player', tags: ['Player', 'hero'], position: [0.75, 1.5],
      sprite: { texture: 'sprites/cave.png', frame: { x: 16, y: 0, width: 16, height: 16 }, anchor: [0.5, 1], size: [0.75, 0.75] },
    });
    expect(lift).toMatchObject({
      name: 'Lift',
      sprite: { size: [1.5, 0.5], fit: 'nineTile', edges: { top: 1, right: 2, bottom: 3, left: 4 }, alpha: 0.5 },
      properties: { width: 1.5, height: 0.5, speed: 1.5, path: [{ x: 0.25, y: 0.75 }, { x: 1.75, y: 0.75 }], next: 'Next/Things/Lift', color: '#112233', kind: 'Fast' },
    });
    expect(lift!.properties).not.toHaveProperty('note');
    expect(nodes('Next').Things!.children!.map(({ name, sprite }) => [name, sprite])).toEqual([['Lift', undefined], ['Lift_2', undefined]]);
  });

  it('uses the prefab with the name of an entity', async () => {
    const prefab = { format: 1, node: { name: 'Player', tags: ['good'], sprite: { texture: 'sprites/cave.png' } } };
    const { nodes, tips } = await run(sample(), { old: { 'prefabs/player.prefab': prefab } });
    expect(nodes('Start').Things!.children![0]).toEqual({ name: 'Player', prefab: 'prefabs/player.prefab', tags: ['good', 'Player', 'hero'], position: [0.75, 1.5] });
    expect(tips![0]).toContain('such as Lift');
  });

  it('keeps what was done in Triangle when it is imported again', async () => {
    const first = await run(sample(), { solid: { 1: 'solid', 3: 'oneWay' } });
    const old = Object.fromEntries(first.files);
    const scene = first.file<SceneFile>('scenes/cave.scene');
    old['scenes/cave.scene'] = { ...scene, lighting: { ambient: '#404040' }, nodes: [...scene.nodes.slice(0, 2), { name: 'Mine' }] };
    old['tiles/cave/Cave.tileset'] = { ...first.file<TilesetFile>('tiles/cave/Cave.tileset'), normalMap: 'n.png', tiles: { 0: { terrain: 'rock' } } };
    old['tiles/cave/n.png'] = await samplePicture();
    const ldtk = sample();
    ldtk.levels[0]!.worldX = -64;
    const { file, options } = await run(ldtk, { old, given: {} });
    expect(file<SceneFile>('scenes/cave.scene')).toMatchObject({
      lighting: { ambient: '#404040' },
      nodes: [{ name: 'MainCamera' }, { name: 'Start', position: [-2, 0] }, { name: 'Mine' }, { name: 'Next', position: [4, 0] }],
    });
    expect(file<TilesetFile>('tiles/cave/Cave.tileset')).toMatchObject({ normalMap: 'n.png', tiles: { 0: { terrain: 'rock', properties: { Wet: true } } } });
    // What was solid stays so, though it has another name than one would guess.
    expect(gridValues(encode(ldtk), options).map(({ solidity }) => solidity)).toEqual(['solid', 'oneWay']);
  });

  it('makes a scene of each level that is one of a row, and of each floor of a map', async () => {
    const row = await run({ ...sample(), worldLayout: 'LinearHorizontal' });
    expect([...row.files.keys()].filter((path) => path.startsWith('scenes/'))).toEqual(['scenes/cave/Start.scene', 'scenes/cave/Next.scene']);
    expect(row.file<SceneFile>('scenes/cave/Next.scene').nodes[1]).toEqual({ name: 'Next', prefab: 'prefabs/cave/Next.prefab' });
    const ldtk = sample();
    ldtk.levels[0]!.worldDepth = 1;
    const floors = await run(ldtk);
    expect([floors.main, floors.files.has('scenes/cave-depth1.scene')]).toEqual(['scenes/cave.scene', true]);
    const { levels, worldLayout: _layout, ...rest } = sample();
    const worlds = await run({ ...rest, levels: [], worldLayout: null, worlds: [{ identifier: 'Over', worldLayout: 'Free', levels: [levels[0]] }, { identifier: 'Under', worldLayout: 'GridVania', levels: [levels[1]] }] });
    expect([...worlds.files.keys()].filter((path) => path.startsWith('scenes/'))).toEqual(['scenes/cave/Over.scene', 'scenes/cave/Under.scene']);
  });

  it('says which files are missing, and does without them', async () => {
    const ldtk = sample();
    const { layerInstances } = ldtk.levels[0]!;
    Object.assign(ldtk.levels[0]!, { layerInstances: null, externalRelPath: 'cave/Start.ldtkl' });
    const nothing = { find: () => null, paths: [] };
    expect(missingFiles(encode(ldtk), nothing)).toEqual(['cave/Start.ldtkl', 'art/cave.png']);
    expect(missingFiles(encode(ldtk), { ...nothing, paths: ['images/cave.png'] })).toEqual(['cave/Start.ldtkl']);
    const { files, notes, nodes } = await run(ldtk, { given: { 'cave/Start.ldtkl': encode({ ...ldtk.levels[0], layerInstances }) } });
    expect(notes[0]).toBe('Left out, because these files are missing: art/cave.png.');
    expect(files.has('tiles/cave/Start-Walls.tilemap')).toBe(false);
    // The values are seen then.
    expect(nodes('Start').Walls!.tilemap).toEqual({ map: 'tiles/cave/Start-Walls-values.tilemap' });
    ldtk.levels.pop();
    await expect(run(ldtk, { given: {} })).rejects.toThrow('Its levels are in other files, which are needed too: art/cave.png, cave/Start.ldtkl');
  });

  it('shows the picture behind a level as LDtk cuts it', async () => {
    const ldtk = sample();
    Object.assign(ldtk.levels[1]!, { bgRelPath: 'art/cave.png', bgPos: 'Cover', __bgPos: { topLeftPx: [0, 0], scale: [4, 4], cropRect: [2, 0, 28, 16] } });
    const { nodes } = await run(ldtk);
    expect(nodes('Next').Picture).toEqual({ name: 'Picture', position: [0, 0], z: -3, sprite: { texture: 'sprites/cave.png', frame: { x: 2, y: 0, width: 28, height: 16 }, size: [3.5, 2], anchor: [0, 0] } });
  });

  it('refuses other files, and old ones', async () => {
    await expect(run({ hello: 1 })).rejects.toThrow('It is no file of LDtk');
    await expect(run({ ...sample(), jsonVersion: '0.9.3' })).rejects.toThrow('It was saved by LDtk 0.9.3. Open it in LDtk 1.0 or newer, and save it there');
  });
});
