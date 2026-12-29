/** Painting tiles into the map of the selected node. */
import { computed, signal, type Signal } from '@preact/signals';
import { apply, DIRECTIONS } from 'triangle/editor';
import { kindOf } from 'triangle/files';
import { formatJson } from '../project/format.ts';
import { type Doc, folderOf } from '../project/project.ts';
import { active, attempt, project, setPartKey, toast } from '../state.ts';
import { type Point, stage } from './stage.ts';
import type { Gesture } from './tools.ts';

export interface TileDef {
  readonly solid?: boolean;
  readonly oneWay?: boolean;
  readonly terrain?: string;
  readonly joins?: readonly (typeof DIRECTIONS)[number][];
  readonly [other: string]: unknown;
}
export interface Tileset {
  readonly format: 1;
  readonly image: string;
  readonly normalMap?: string;
  readonly grid: { readonly width: number; readonly height: number; readonly spacing?: number; readonly margin?: number };
  readonly tiles?: Readonly<Record<string, TileDef>>;
}
interface Chunk { readonly column: number; readonly row: number; readonly width: number; readonly cells: readonly number[] }
export interface Tilemap { readonly format: 1; readonly tileset: string; readonly tileSize?: readonly [number, number]; readonly shape?: string; readonly chunks: readonly Chunk[] }

/** A pattern of tiles, row by row. 0 rubs out. */
export interface Brush { readonly width: number; readonly cells: readonly number[]; readonly terrain?: string }
export type PaintMode = 'pen' | 'rectangle' | 'fill' | 'erase' | 'pick';

export const brush: Signal<Brush> = signal({ width: 1, cells: [1] });
export const mode: Signal<PaintMode> = signal('pen');

/** From one file to another that it names. */
export function fromFile(file: string, path: string): string {
  const parts = folderOf(file).split('/').slice(0, -1);
  for (const part of path.split('/')) part === '..' ? parts.pop() : part !== '.' && parts.push(part);
  return parts.join('/');
}

/** How `file` has to write the path of another one. */
export function toFile(file: string, path: string): string {
  const from = folderOf(file).split('/').slice(0, -1);
  const to = path.split('/');
  while (from.length > 0 && from[0] === to[0]) { from.shift(); to.shift(); }
  return [...from.map(() => '..'), ...to].join('/');
}

/** The map of the selected node and its tileset. Files from Tiled are shown, but changed in Tiled. */
export const openMap = computed(() => {
  const open = project.value;
  const path = active.value?.def.tilemap?.map;
  if (open === null || path === undefined || !open.paths.value.includes(path)) return null;
  try {
    const doc = open.json<Tilemap>(path);
    if (doc.value.value.format !== 1) return { foreign: true as const, path };
    const setPath = fromFile(path, doc.value.value.tileset);
    if (!open.paths.value.includes(setPath)) return null;
    const set = open.json<Tileset>(setPath);
    if (set.value.value.format !== 1) return { foreign: true as const, path };
    return { foreign: false as const, path, doc, set, setPath, image: fromFile(setPath, set.value.value.image) };
  } catch (error) {
    console.warn(error);
    return null;
  }
});

// Cells

const SIZE = 16;
const keyOf = (column: number, row: number): string => `${Math.floor(column / SIZE)},${Math.floor(row / SIZE)}`;

/** All cells of a map in squares of 16 by 16, which are quick to change. */
class Cells {
  readonly #squares = new Map<string, number[]>();

  constructor(chunks: readonly Chunk[]) {
    for (const { column, row, width, cells } of chunks) cells.forEach((cell, index) => { if (cell !== 0) this.set(column + (index % width), row + Math.floor(index / width), cell); });
  }

  get(column: number, row: number): number {
    return this.#squares.get(keyOf(column, row))?.[place(column, row)] ?? 0;
  }

  set(column: number, row: number, cell: number): void {
    const key = keyOf(column, row);
    let square = this.#squares.get(key);
    if (square === undefined) {
      if (cell === 0) return;
      this.#squares.set(key, (square = new Array<number>(SIZE * SIZE).fill(0)));
    }
    square[place(column, row)] = cell;
  }

  chunks(): Chunk[] {
    return [...this.#squares].filter(([, cells]) => cells.some((cell) => cell !== 0))
      .map(([key, cells]) => { const [x, y] = key.split(',').map(Number) as [number, number]; return { column: x * SIZE, row: y * SIZE, width: SIZE, cells: [...cells] }; })
      .sort((a, b) => a.row - b.row || a.column - b.column);
  }
}

const mod = (value: number): number => ((value % SIZE) + SIZE) % SIZE;
const place = (column: number, row: number): number => mod(row) * SIZE + mod(column);

const STEPS: Readonly<Record<(typeof DIRECTIONS)[number], readonly [number, number]>> = {
  top: [0, -1], topRight: [1, -1], right: [1, 0], bottomRight: [1, 1], bottom: [0, 1], bottomLeft: [-1, 1], left: [-1, 0], topLeft: [-1, -1],
};

/** Picks the tile of a terrain whose joins fit best to the cells around, for a cell and its neighbors. */
function fitTerrain(cells: Cells, tiles: Readonly<Record<string, TileDef>>, terrain: string, column: number, row: number): void {
  const isTerrain = (x: number, y: number): boolean => tiles[(cells.get(x, y) & 0x1fffffff) - 1]?.terrain === terrain;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const [x, y] = [column + dx, row + dy];
      if (!isTerrain(x, y)) continue;
      const around = new Set(DIRECTIONS.filter((each) => isTerrain(x + STEPS[each][0], y + STEPS[each][1])));
      let best = -1;
      let bestScore = -Infinity;
      for (const [id, { terrain: own, joins = [] }] of Object.entries(tiles)) {
        if (own !== terrain) continue;
        let score = 0;
        for (const each of DIRECTIONS) {
          // Corners matter less, since many sets leave them out.
          const weight = STEPS[each][0] !== 0 && STEPS[each][1] !== 0 ? 1 : 4;
          score += around.has(each) === joins.includes(each) ? weight : -weight;
        }
        if (score > bestScore) [best, bestScore] = [Number(id), score];
      }
      if (best >= 0) cells.set(x, y, best + 1);
    }
  }
}

/** The corners of cells on the screen's world, to show what will be painted. */
export function outlineOfCells(id: string, column: number, row: number, columns = 1, rows = 1): Point[] | null {
  const size = stage.view.peek()?.tileSizeOf(id);
  if (!size) return null;
  const at = stage.matrixOf(id);
  const [x, y] = [column * size.x, row * size.y];
  return [[x, y], [x + columns * size.x, y], [x + columns * size.x, y + rows * size.y], [x, y + rows * size.y]].map(([px, py]) => apply(at, px!, py!));
}

export function startPainting(from: Point, event: PointerEvent): Gesture | null {
  const map = openMap.peek();
  const node = active.peek();
  const view = stage.view.peek();
  if (map === null || node === null || view === null) {
    toast('info', 'Select a tile map first', 'Then choose tiles in the Tile palette and paint them here.');
    return null;
  }
  if (map.foreign) {
    toast('info', 'This map was made with Tiled', 'Change it there. The editor shows the new one after you add it again.');
    return null;
  }
  const { doc, set } = map;
  const start = view.cellAt(node.id, from.x, from.y);
  if (start === null) return null;
  const before = doc.value.peek();
  const { history } = project.peek()!;
  const { width, cells: pattern, terrain } = brush.peek();
  const height = pattern.length / width;
  const tiles = set.value.peek().tiles ?? {};
  // With Shift, a rectangle is painted, and the right button rubs out.
  const how = event.altKey ? 'pick' : event.button === 2 ? 'erase' : event.shiftKey ? 'rectangle' : mode.peek();
  const wrap = (value: number, length: number): number => ((value % length) + length) % length;
  const patternAt = (column: number, row: number): number => (how === 'erase' ? 0 : pattern[wrap(row - start.row, height) * width + wrap(column - start.column, width)]!);
  if (how === 'pick') {
    const cell = new Cells(before.chunks).get(start.column, start.row);
    if (cell !== 0) brush.value = { width: 1, cells: [cell] };
    return { move: () => {} };
  }
  history.seal();
  const cells = new Cells(before.chunks);
  const paint = (column: number, row: number): void => {
    cells.set(column, row, patternAt(column, row));
    if (terrain !== undefined || how === 'erase') for (const name of new Set(Object.values(tiles).map((each) => each.terrain))) if (name !== undefined) fitTerrain(cells, tiles, name, column, row);
  };
  const show = (): void => history.change(doc as Doc<Tilemap>, how === 'erase' ? 'Rub out tiles' : 'Paint tiles', { ...before, chunks: cells.chunks() }, 'tiles');
  if (how === 'fill') {
    const old = cells.get(start.column, start.row);
    const edge = 64;
    const open: [number, number][] = [[start.column, start.row]];
    const seen = new Set<string>();
    while (open.length > 0) {
      const [column, row] = open.pop()!;
      const key = `${column},${row}`;
      if (seen.has(key) || cells.get(column, row) !== old || Math.abs(column - start.column) > edge || Math.abs(row - start.row) > edge) continue;
      seen.add(key);
      open.push([column + 1, row], [column - 1, row], [column, row + 1], [column, row - 1]);
    }
    for (const key of seen) { const [column, row] = key.split(',').map(Number) as [number, number]; paint(column, row); }
    show();
    return { move: () => {}, end: () => history.seal() };
  }
  let last = start;
  const stamp = ({ column, row }: { column: number; row: number }): void => {
    for (let y = 0; y < (how === 'erase' ? 1 : height); y++) for (let x = 0; x < (how === 'erase' ? 1 : width); x++) paint(column + x, row + y);
  };
  if (how !== 'rectangle') { stamp(start); show(); }
  return {
    move: (to) => {
      const now = view.cellAt(node.id, to.x, to.y);
      if (now === null || (now.column === last.column && now.row === last.row)) return;
      if (how !== 'rectangle') {
        // Quick strokes skip cells, which are filled in here.
        const steps = Math.max(Math.abs(now.column - last.column), Math.abs(now.row - last.row));
        for (let step = 1; step <= steps; step++) stamp({ column: Math.round(last.column + ((now.column - last.column) * step) / steps), row: Math.round(last.row + ((now.row - last.row) * step) / steps) });
        show();
      }
      last = now;
      stage.draw();
    },
    end: () => {
      if (how === 'rectangle') {
        for (let row = Math.min(start.row, last.row); row <= Math.max(start.row, last.row); row++) for (let column = Math.min(start.column, last.column); column <= Math.max(start.column, last.column); column++) paint(column, row);
        show();
      }
      history.seal();
    },
  };
}

/** Makes a tileset from an image, a map that uses it, and gives the map to the node. */
export async function createMap(id: string, name: string, image: string, tile: readonly [number, number]): Promise<void> {
  await attempt('Could not make the tile map', async () => {
    const open = project.peek()!;
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'map';
    let setPath = open.filesOfKind('json').find((path) => path.endsWith('.tileset') && fromFile(path, open.json<Tileset>(path).value.peek().image ?? '') === image);
    if (setPath === undefined) {
      setPath = `tiles/${image.slice(image.lastIndexOf('/') + 1).replace(/\.\w+$/, '')}.tileset`;
      if (open.has(setPath)) setPath = setPath.replace('.tileset', '_2.tileset');
      await open.write(setPath, formatJson({ format: 1, image: toFile(setPath, image), grid: { width: tile[0], height: tile[1] } }));
    }
    let path = `tiles/${base}.tilemap`;
    for (let number = 2; open.has(path); number++) path = `tiles/${base}_${number}.tilemap`;
    await open.write(path, formatJson({ format: 1, tileset: toFile(path, setPath), chunks: [] }));
    setPartKey(id, 'tilemap', 'map', path);
  });
}

export const isMapFile = (path: string): boolean => path.endsWith('.tilemap') || (kindOf(path) === 'json' && /\.tmj$/.test(path));
