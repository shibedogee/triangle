/** Makes tile maps, prefabs and scenes out of a project of LDtk. */
import type { NodeDef, SceneFile, TileDef, TilemapFile, TilesetFile } from 'triangle/files';
import { importAseprite, isAseprite } from '../aseprite/index.ts';
import { emptyPicture, encodePng, sizeOfPng } from '../png.ts';
import { type Imported, Names, nameOf, type ReadFile, readObject, relativeTo, safeName, withoutEnding } from '../types.ts';
import { entityNode, fieldsOf, type Pictures, type Units } from './entities.ts';
import { type Layer, type LayerDef, type LdtkProject, type Level, readLdtkJson, type TilesetDef, type World } from './format.ts';
import { type PlacedTiles, placeTiles, toChunks } from './tiles.ts';

/** Whether bodies collide with a value of an IntGrid layer. */
export type Solidity = 'open' | 'solid' | 'oneWay';

/** A value that cells of an IntGrid layer can have. */
export interface GridValue {
  readonly layer: string;
  readonly value: number;
  /** Null if it has none. */
  readonly name: string | null;
  /** `#RRGGBB` */
  readonly color: string;
}

export interface LdtkOptions {
  /** What the files are named after. */
  readonly name: string;
  readonly pixelsPerMeter: number;
  /** The size of the picture of the game in pixels at zoom 1. */
  readonly display: { readonly width: number; readonly height: number };
  /** Gives a file that came along, by its path from the LDtk file. */
  readonly find: (path: string) => Uint8Array<ArrayBuffer> | null;
  /** All files of the Triangle project. */
  readonly paths: readonly string[];
  readonly read: ReadFile;
  /** By default it is what the project had before, or guessed from the names. */
  readonly solidityOf?: (value: GridValue) => Solidity;
}

/** Without levels that are in files of their own. */
const levelsOf = ({ levels, worlds = [] }: LdtkProject): readonly Level[] => [...levels, ...worlds.flatMap((world) => world.levels)];

/** An image that the project has, or null. */
function imageIn(paths: readonly string[], relPath: string): string | null {
  const name = safeName(isAseprite(relPath) ? `${withoutEnding(nameOf(relPath))}.png` : nameOf(relPath));
  return paths.find((path) => path === `sprites/${name}`) ?? paths.find((path) => nameOf(path) === name) ?? null;
}

/** The files that an LDtk file needs beside itself and that are neither given nor in the project. */
export function missingFiles(data: Uint8Array, { find, paths }: Pick<LdtkOptions, 'find' | 'paths'>): string[] {
  const project = readLdtkJson(data);
  const levels = levelsOf(project);
  const images = [...project.defs.tilesets.map(({ relPath }) => relPath), ...levels.map(({ bgRelPath }) => bgRelPath)].filter((path) => path !== null);
  const files = levels.filter(({ layerInstances }) => layerInstances === null).map(({ externalRelPath }) => externalRelPath).filter((path) => path !== null);
  return [...new Set([...files.filter((path) => find(path) === null), ...images.filter((path) => find(path) === null && imageIn(paths, path) === null)])];
}

const OPEN = /water|lava|liquid|ladder|vine|rope|grass|floor|path|road|void|empty|trigger|zone|area|spike|hazard|shadow|background/i;
const ONE_WAY = /one.?way|platform|semi.?solid|jump.?through/i;
const SOLID = /wall|solid|ground|dirt|earth|stone|rock|brick|block|colli|obstacle|cliff|metal|wood|ice|terrain/i;

function guess({ name, layer }: GridValue): Solidity {
  if (name !== null && name !== '') {
    if (ONE_WAY.test(name)) return 'oneWay';
    if (OPEN.test(name)) return 'open';
    if (SOLID.test(name)) return 'solid';
  }
  return /wall|solid|colli/i.test(layer) ? 'solid' : 'open';
}

const valuesPath = (name: string, layer: string): string => `tiles/${name}/${safeName(layer)}-values.tileset`;

/** Every value of the IntGrid layers, and whether it is solid: as in the project, or guessed from the names. */
export function gridValues(data: Uint8Array, { name, read }: Pick<LdtkOptions, 'name' | 'read'>): (GridValue & { readonly solidity: Solidity })[] {
  return readLdtkJson(data).defs.layers.flatMap(({ identifier: layer, intGridValues }) => {
    const old = readObject<TilesetFile>(read, valuesPath(name, layer));
    return intGridValues.map(({ value, identifier, color }) => {
      const each: GridValue = { layer, value, name: identifier, color };
      const before = Object.values(old?.tiles ?? {}).find(({ properties }) => properties?.value === value);
      return { ...each, solidity: before === undefined ? guess(each) : before.oneWay ? 'oneWay' : before.solid ? 'solid' : 'open' };
    });
  });
}

/** An image with its tiles, once it is known where it is. */
interface Tileset {
  readonly path: string;
  readonly tileSize: number;
  readonly idOf: (x: number, y: number) => number;
}

export async function importLdtk(data: Uint8Array, options: LdtkOptions): Promise<Imported> {
  const project = readLdtkJson(data);
  const { name, pixelsPerMeter, paths, read } = options;
  const units: Units = { pixelsPerMeter };
  const files = new Map<string, Uint8Array<ArrayBuffer> | object>();
  const notes: string[] = [];
  const missing = new Set<string>();

  // Images

  const images = new Map<string, Promise<{ readonly path: string; readonly width: number | null } | null>>();
  /** The path of an image in the project. What came along replaces what is there. */
  const imageOf = (relPath: string): Promise<{ readonly path: string; readonly width: number | null } | null> => {
    const known = images.get(relPath);
    if (known !== undefined) return known;
    const load = async () => {
      const found = options.find(relPath);
      const had = imageIn(paths, relPath);
      if (found === null) {
        if (had === null) missing.add(relPath);
        return had === null ? null : { path: had, width: sizeOfPng(read(had) ?? new Uint8Array())?.width ?? null };
      }
      const path = had ?? `sprites/${safeName(nameOf(relPath))}`;
      if (!isAseprite(relPath)) {
        files.set(path, found);
        return { path, width: sizeOfPng(found)?.width ?? null };
      }
      const imported = await importAseprite(found, { path: withoutEnding(path), tiles: `tiles/${name}/`, read });
      for (const [each, content] of imported.files) files.set(each, content);
      return { path: imported.main, width: sizeOfPng(imported.files.get(imported.main) as Uint8Array)?.width ?? null };
    };
    const image = load();
    images.set(relPath, image);
    return image;
  };

  // Tilesets

  const names = new Names();
  const tilesets = new Map<number, Tileset>();
  const pictures = new Map<number, string>();
  let hasIcons = false;
  for (const def of project.defs.tilesets) {
    if (def.relPath === null) continue;
    const image = await imageOf(def.relPath);
    if (image === null) continue;
    pictures.set(def.uid, image.path);
    const path = `tiles/${name}/${names.free(safeName(def.identifier))}.tileset`;
    const { tileGridSize: size, spacing, padding } = def;
    // The engine counts tiles in the image as it is now.
    const columns = Math.max(Math.floor(((image.width ?? def.pxWid) - 2 * padding + spacing) / (size + spacing)), 1);
    const idOf = (x: number, y: number): number => {
      const [column, row] = [(x - padding) / (size + spacing), (y - padding) / (size + spacing)];
      return Number.isInteger(column) && Number.isInteger(row) && column >= 0 && row >= 0 && column < columns ? row * columns + column : -1;
    };
    files.set(path, tilesetFile(def, relativeTo(path, image.path), idOf, readObject<TilesetFile>(read, path)));
    tilesets.set(def.uid, { path, tileSize: size, idOf });
  }

  const solidities = new Map(gridValues(data, options).map((each) => [`${each.layer} ${each.value}`, options.solidityOf?.(each) ?? each.solidity]));
  const valueSets = new Map<number, { readonly path: string; readonly tiles: ReadonlyMap<number, number> }>();
  for (const { identifier, uid, intGridValues, gridSize } of project.defs.layers) {
    if (intGridValues.length === 0) continue;
    const path = valuesPath(name, identifier);
    const image = path.replace(/\.tileset$/, '.png');
    files.set(image, await squares(intGridValues.map(({ color }) => color), gridSize));
    const old = Object.values(readObject<TilesetFile>(read, path)?.tiles ?? {});
    const tiles = intGridValues.map(({ value, identifier: label }, index): [number, TileDef] => {
      const { solid: _solid, oneWay: _oneWay, ...before } = old.find(({ properties }) => properties?.value === value) ?? {};
      const solidity = solidities.get(`${identifier} ${value}`)!;
      const properties = { ...before.properties, value, ...(label !== null && label !== '' && { name: label }) };
      return [index, { ...(solidity === 'solid' && { solid: true }), ...(solidity === 'oneWay' && { oneWay: true }), ...before, properties }];
    });
    const file: TilesetFile = { format: 1, image: nameOf(image), grid: { width: gridSize, height: gridSize }, tiles: Object.fromEntries(tiles) };
    files.set(path, file);
    valueSets.set(uid, { path, tiles: new Map(intGridValues.map(({ value }, index) => [value, index])) });
  }

  // Levels

  const worlds: readonly World[] = project.worlds !== undefined && project.worlds.length > 0 ? project.worlds : [{ identifier: name, worldLayout: project.worldLayout, levels: project.levels }];
  const layerDefs = new Map(project.defs.layers.map((def) => [def.uid, def]));
  const entityDefs = new Map(project.defs.entities.map((def) => [def.uid, def]));
  /** From the back to the front. What scripts add, at 0, is between the layers before and behind the entities. */
  const depths = new Map([...project.defs.layers].reverse().map(({ uid }, index) => [uid, index]));
  const entityLayer = project.defs.layers.find(({ type }) => type === 'Entities');
  const middle = entityLayer === undefined ? depths.size : depths.get(entityLayer.uid)!;

  const full = new Map<Level, readonly Layer[]>();
  for (const level of worlds.flatMap(({ levels }) => levels)) {
    if (level.layerInstances !== null) full.set(level, level.layerInstances);
    else {
      const found = level.externalRelPath === null ? null : options.find(level.externalRelPath);
      if (found === null) missing.add(level.externalRelPath ?? level.identifier);
      else full.set(level, (JSON.parse(new TextDecoder().decode(found)) as Level).layerInstances ?? []);
    }
  }

  // Entities can name others anywhere, so all of them need their names first.
  const nodeNames = new Map<string, string>();
  const nodePaths = new Map<string, string>();
  for (const [{ identifier }, layers] of full) {
    for (const { __identifier: layer, entityInstances } of layers) {
      const taken = new Names();
      for (const { __identifier: entity, iid } of entityInstances) {
        const free = taken.free(entity);
        nodeNames.set(iid, free);
        nodePaths.set(iid, `${identifier}/${layer}/${free}`);
      }
    }
  }
  const prefabs = new Map(paths.filter((path) => path.endsWith('.prefab') && !path.startsWith(`prefabs/${name}/`)).map((path) => [withoutEnding(nameOf(path)).toLowerCase().replace(/[^a-z0-9]/g, ''), path]));
  const lonely = new Set<string>();
  const sources: Pictures = { imageOf: (uid) => { if (!pictures.has(uid) && project.defs.tilesets.some((each) => each.uid === uid && each.relPath === null)) hasIcons = true; return pictures.get(uid) ?? null; } };
  const white = `tiles/${name}/white.png`;

  const makeLevel = async (level: Level, layers: readonly Layer[], [worldX, worldY]: readonly [number, number]): Promise<NodeDef> => {
    const taken = new Names();
    for (const { __identifier } of layers) taken.free(__identifier);
    const children: NodeDef[] = [];
    const back = { position: [0, 0] as const, z: -1 - middle };
    if (!files.has(white)) files.set(white, await encodePng({ width: 4, height: 4, data: new Uint8Array(64).fill(255) }));
    children.push({ name: taken.free('Color'), ...back, sprite: { texture: white, tint: level.__bgColor, size: [level.pxWid / pixelsPerMeter, level.pxHei / pixelsPerMeter], anchor: [0, 0] } });
    const image = level.bgRelPath === null || level.__bgPos === null ? null : await imageOf(level.bgRelPath);
    if (image !== null) {
      const { topLeftPx: [left, top], scale: [scaleX, scaleY], cropRect: [x, y, width, height] } = level.__bgPos!;
      const sprite: NodeDef['sprite'] = level.bgPos === 'Repeat'
        ? { texture: image.path, size: [level.pxWid / pixelsPerMeter, level.pxHei / pixelsPerMeter], anchor: [0, 0], fit: 'tile' }
        : { texture: image.path, frame: { x, y, width, height }, size: [(width * scaleX) / pixelsPerMeter, (height * scaleY) / pixelsPerMeter], anchor: [0, 0] };
      children.push({ name: taken.free('Picture'), ...back, position: level.bgPos === 'Repeat' ? [0, 0] : [left / pixelsPerMeter, top / pixelsPerMeter], sprite });
    }
    const showsTiles = layers.some((layer) => tilesets.has(tilesetOf(layer)) && layer.autoLayerTiles.length + layer.gridTiles.length > 0);
    for (const layer of [...layers].reverse()) {
      const def = layerDefs.get(layer.layerDefUid);
      if (def === undefined) continue;
      const parts = layer.__type === 'Entities' ? makeEntities(layer) : makeTiles(level, layer, def, showsTiles);
      if (parts === null) continue;
      children.push({ name: layer.__identifier, ...placeLayer(level, layer, def, [worldX, worldY], parts.offset), ...parts.node });
    }
    const properties = fieldsOf(level.fieldInstances, { ...units, gridSize: 1, paths: nodePaths, pictures: sources });
    return { name: level.identifier, ...(properties !== null && { properties }), children };
  };

  /** Where a layer is, and how it follows the camera. */
  const placeLayer = (level: Level, layer: Layer, def: LayerDef, [worldX, worldY]: readonly [number, number], [offsetX, offsetY]: readonly [number, number]): Partial<NodeDef> => {
    const { parallaxFactorX: factorX = 0, parallaxFactorY: factorY = 0, parallaxScaling = false } = def;
    const [x, y] = [layer.__pxTotalOffsetX + offsetX, layer.__pxTotalOffsetY + offsetY];
    const z = depths.get(def.uid)! - middle;
    const common: Partial<NodeDef> = {
      ...(z !== 0 && { z }),
      ...(layer.__type === 'Entities' && layer.__opacity !== 1 && { opacity: layer.__opacity }),
      ...(!layer.visible && { visible: false }),
    };
    if (factorX === 0 && factorY === 0) return { ...(x !== 0 || y !== 0) && { position: [x / pixelsPerMeter, y / pixelsPerMeter] }, ...common };
    // LDtk moves it by a part of what the camera is away from the corner of the level, or from its middle
    // if it isn't scaled. In Triangle it is what the camera is away from the middle of the world.
    const scale = parallaxScaling && factorX !== 0 ? Math.max(0.01, 1 - factorX) : 1;
    const from = parallaxScaling ? [worldX, worldY] as const : [worldX + level.pxWid / 2, worldY + level.pxHei / 2] as const;
    return {
      position: [(x * scale - from[0] * factorX) / pixelsPerMeter, (y * scale - from[1] * factorY) / pixelsPerMeter],
      ...(scale !== 1 && { scale: [scale, scale] }),
      ...common,
      parallax: { factor: [1 - factorX, 1 - factorY] },
    };
  };

  const makeTiles = (level: Level, layer: Layer, def: LayerDef, showsTiles: boolean): { readonly node: Partial<NodeDef>; readonly offset: readonly [number, number] } | null => {
    const path = `tiles/${name}/${safeName(level.identifier)}-${safeName(layer.__identifier)}`;
    const set = tilesets.get(tilesetOf(layer));
    const placed = set === undefined ? null : placeTiles([...layer.autoLayerTiles, ...layer.gridTiles], { ...set, gridSize: layer.__gridSize, pivot: [def.tilePivotX ?? 0, def.tilePivotY ?? 0] });
    const hasTiles = placed !== null && placed.chunks.length + placed.loose.length > 0;
    if (hasTiles) files.set(`${path}.tilemap`, tilemapFile(`${path}.tilemap`, set!.path, placed));
    // Where tiles lie on each other, each of them is partly clear, which the opacity of a node would hide.
    const tiles: NodeDef['tilemap'] = { map: `${path}.tilemap`, collides: false, ...(layer.__opacity !== 1 && { alpha: layer.__opacity }) };

    const values = valueSets.get(def.uid);
    if (values === undefined || layer.intGridCsv.every((value) => value === 0)) return hasTiles ? { node: { tilemap: tiles }, offset: placed.offset } : null;
    const cells = layer.intGridCsv.flatMap((value, index) => {
      const tile = values.tiles.get(value);
      return tile === undefined ? [] : [[index % layer.__cWid, Math.floor(index / layer.__cWid), tile + 1] as const];
    });
    const valuesFile = `${path}-values.tilemap`;
    files.set(valuesFile, tilemapFile(valuesFile, values.path, { chunks: toChunks(cells), loose: [] }));
    // What moves with the camera is nothing to stand on.
    const isFar = (def.parallaxFactorX ?? 0) !== 0 || (def.parallaxFactorY ?? 0) !== 0;
    const isSolid = !isFar && def.intGridValues.some(({ value }) => solidities.get(`${def.identifier} ${value}`) !== 'open');
    return {
      node: {
        // The values are for scripts and collisions. They are only seen in levels that have no tiles yet.
        tilemap: { map: valuesFile, ...(!isSolid && { collides: false }), ...(showsTiles && { alpha: 0 }) },
        ...(hasTiles && { children: [{ name: 'Tiles', ...(placed.offset.some((each) => each !== 0) && { position: [placed.offset[0] / pixelsPerMeter, placed.offset[1] / pixelsPerMeter] }), tilemap: tiles }] }),
      },
      offset: [0, 0],
    };
  };

  const makeEntities = (layer: Layer): { readonly node: Partial<NodeDef>; readonly offset: readonly [number, number] } | null => {
    if (layer.entityInstances.length === 0) return null;
    const children = layer.entityInstances.map((entity) => {
      const prefab = prefabs.get(entity.__identifier.toLowerCase().replace(/[^a-z0-9]/g, ''));
      if (prefab === undefined) lonely.add(entity.__identifier);
      const own = prefab === undefined ? null : readObject<{ readonly node: NodeDef }>(read, prefab);
      return entityNode(entity, nodeNames.get(entity.iid)!, entityDefs.get(entity.defUid), {
        ...units, gridSize: layer.__gridSize, paths: nodePaths, pictures: sources,
        prefab: prefab === undefined ? null : { path: prefab, tags: own?.node?.tags ?? [] },
      });
    });
    return { node: { children }, offset: [0, 0] };
  };

  // Scenes

  const scenes: string[] = [];
  for (const { identifier, worldLayout, levels } of worlds) {
    const isFlat = worldLayout === 'LinearHorizontal' || worldLayout === 'LinearVertical';
    const folder = worlds.length > 1 ? `${name}/${safeName(identifier)}` : name;
    const placed: { readonly level: Level; readonly prefab: string; readonly at: readonly [number, number] }[] = [];
    for (const level of levels) {
      const layers = full.get(level);
      if (layers === undefined) continue;
      const at = isFlat ? [0, 0] as const : [level.worldX, level.worldY] as const;
      const prefab = `prefabs/${name}/${safeName(level.identifier)}.prefab`;
      files.set(prefab, { format: 1, name: level.identifier, node: await makeLevel(level, layers, at) });
      placed.push({ level, prefab, at });
    }
    // Levels in a row are played one after the other. Those on a map belong together, on each of its floors.
    const groups = new Map<string, typeof placed>();
    for (const each of placed) {
      const { identifier: label, worldDepth: depth } = each.level;
      const path = isFlat ? `scenes/${folder}/${safeName(label)}.scene` : `scenes/${folder}${depth === 0 ? '' : `-depth${depth}`}.scene`;
      groups.set(path, [...(groups.get(path) ?? []), each]);
    }
    for (const [path, group] of [...groups].sort(([, [a]], [, [b]]) => (isFlat ? 0 : Math.abs(a!.level.worldDepth) - Math.abs(b!.level.worldDepth)))) {
      files.set(path, sceneOf(path, group, full, options, nodePaths, readObject<SceneFile>(read, path)));
      scenes.push(path);
    }
  }
  if (scenes.length === 0) {
    const [first] = missing;
    throw new Error(first === undefined ? 'It has no levels' : `Its levels are in other files, which are needed too: ${[...missing].join(', ')}`);
  }

  if (missing.size > 0) notes.push(`Left out, because these files are missing: ${[...missing].join(', ')}.`);
  if (hasIcons) notes.push('Pictures from the icons that come with LDtk are left out.');
  const tips = lonely.size === 0 ? [] : [`Make a prefab with the name of an entity, such as ${[...lonely][0]}, and import the file again: it takes the place of all of them.`];
  return { files, main: scenes[0]!, notes, tips };
}

const tilesetOf = ({ overrideTilesetUid, __tilesetDefUid }: Layer): number => overrideTilesetUid ?? __tilesetDefUid ?? -1;

function tilemapFile(path: string, tileset: string, { chunks, loose }: Pick<PlacedTiles, 'chunks' | 'loose'>): TilemapFile {
  return { format: 1, tileset: relativeTo(path, tileset), chunks, ...(loose.length > 0 && { loose }) };
}

/** What was set in Triangle stays, such as solid tiles, terrains and the normal map. */
function tilesetFile({ tileGridSize: size, spacing, padding, pxWid, customData = [], enumTags = [] }: TilesetDef, image: string, idOf: Tileset['idOf'], old: TilesetFile | null): TilesetFile {
  const tiles: Record<string, TileDef> = { ...old?.tiles };
  const columns = Math.max(Math.floor((pxWid - 2 * padding + spacing) / (size + spacing)), 1);
  const add = (tile: number, properties: NonNullable<TileDef['properties']>): void => {
    const id = idOf(padding + (tile % columns) * (size + spacing), padding + Math.floor(tile / columns) * (size + spacing));
    if (id >= 0) tiles[id] = { ...tiles[id], properties: { ...tiles[id]?.properties, ...properties } };
  };
  for (const { enumValueId, tileIds } of enumTags) for (const tile of tileIds) add(tile, { [enumValueId]: true });
  for (const { tileId, data } of customData) add(tileId, { data });
  return {
    format: 1,
    image,
    ...(old?.normalMap !== undefined && { normalMap: old.normalMap }),
    grid: { width: size, height: size, ...(spacing !== 0 && { spacing }), ...(padding !== 0 && { margin: padding }) },
    ...(Object.keys(tiles).length > 0 && { tiles }),
  };
}

/** One square for each value, in its color. */
function squares(colors: readonly string[], size: number): Promise<Uint8Array<ArrayBuffer>> {
  const picture = emptyPicture(colors.length * size, size);
  colors.forEach((color, index) => {
    const value = Number.parseInt(color.slice(1), 16);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const isEdge = x === 0 || y === 0 || x === size - 1 || y === size - 1;
        picture.data.set([value >> 16, (value >> 8) & 255, value & 255, isEdge ? 230 : 150], (y * picture.width + index * size + x) * 4);
      }
    }
  });
  return encodePng(picture);
}

/** A new scene with a camera, or the old one with levels where they are now. */
function sceneOf(
  path: string,
  levels: readonly { readonly level: Level; readonly prefab: string; readonly at: readonly [number, number] }[],
  full: ReadonlyMap<Level, readonly Layer[]>,
  { pixelsPerMeter, display }: LdtkOptions,
  nodePaths: ReadonlyMap<string, string>,
  old: SceneFile | null,
): SceneFile {
  const nodes = levels.map(({ level, prefab, at }): NodeDef => ({
    name: level.identifier, prefab, ...((at[0] !== 0 || at[1] !== 0) && { position: [at[0] / pixelsPerMeter, at[1] / pixelsPerMeter] }),
  }));
  if (Array.isArray(old?.nodes)) {
    const known = new Set(old.nodes.map(({ prefab }) => prefab));
    const kept = old.nodes.map((node) => {
      const now = nodes.find(({ prefab }) => prefab === node.prefab);
      if (now === undefined) return node;
      const { position: _old, ...rest } = node;
      return { ...rest, ...(now.position !== undefined && { position: now.position }) };
    });
    return { ...old, nodes: [...kept, ...nodes.filter(({ prefab }) => !known.has(prefab))] };
  }
  const [left, top] = [Math.min(...levels.map(({ at }) => at[0])), Math.min(...levels.map(({ at }) => at[1]))];
  const right = Math.max(...levels.map(({ at, level }) => at[0] + level.pxWid));
  const bottom = Math.max(...levels.map(({ at, level }) => at[1] + level.pxHei));
  const hero = levels.flatMap(({ level, at }) => (full.get(level) ?? []).flatMap(({ entityInstances }) => entityInstances.filter(({ __identifier }) => /^(player|hero)/i.test(__identifier)).map(({ iid, px }) => ({ at, level, iid, px }))))[0];
  const { level, at } = hero ?? levels[0]!;
  // Whole numbers keep pixels square.
  const zoom = Math.max(1, Math.floor(Math.min(display.width / level.pxWid, display.height / level.pxHei)));
  const middle = hero === undefined ? [level.pxWid / 2, level.pxHei / 2] as const : hero.px;
  const camera: NodeDef = {
    name: 'MainCamera',
    position: [(at[0] + middle[0]) / pixelsPerMeter, (at[1] + middle[1]) / pixelsPerMeter],
    camera: {
      zoom,
      ...(hero !== undefined && { follow: nodePaths.get(hero.iid)! }),
      limits: { x: left / pixelsPerMeter, y: top / pixelsPerMeter, width: (right - left) / pixelsPerMeter, height: (bottom - top) / pixelsPerMeter },
    },
  };
  return { format: 1, name: withoutEnding(nameOf(path)), nodes: [camera, ...nodes] };
}
