import type { Rect } from '../math.ts';
import { NavGrid, type NavSource } from './nav-grid.ts';
import { NavPoints } from './nav-points.ts';
import type { Node2D } from './node.ts';
import type { ScenePhysics } from './physics.ts';
import { current } from './running.ts';
import type { Tilemap } from './tilemap.ts';

/** What a `NavGrid` is made from. */
export interface NavGridOptions {
  /** The part of the world to cover. */
  readonly area: Rect;
  /** Meters per cell. Smaller is more exact and slower. */
  readonly cellSize: number;
  /** Bodies of these categories are in the way. Only static ones count. Default all. */
  readonly blockedBy?: readonly string[];
  /** Keeps paths this many meters away from walls. Default 0. */
  readonly clearance?: number;
}

const MAX_CELLS = 4_000_000;

/** The static bodies of a scene, seen as cells. */
function fromBodies(root: Node2D, physics: ScenePhysics, options: NavGridOptions): NavSource {
  const { area, cellSize, blockedBy, clearance = 0 } = options;
  if (!(cellSize > 0) || !(area.width > 0) || !(area.height > 0)) {
    throw new RangeError('A navigation grid needs an area and a cellSize above 0');
  }
  const columns = Math.ceil(area.width / cellSize - 1e-9);
  const rows = Math.ceil(area.height / cellSize - 1e-9);
  if (columns * rows > MAX_CELLS) {
    throw new RangeError(`A navigation grid of ${columns} x ${rows} cells is too large. Use a larger cellSize`);
  }
  // A body that only touches the edge of a cell isn't in it.
  const size = cellSize * 0.98 + 2 * clearance;
  const isStatic = (node: Node2D): boolean => node.has('body') && node.body.type === 'static';
  return {
    shape: 'square',
    area: () => ({ x: 0, y: 0, width: columns, height: rows }),
    toGrid: (x, y) => ({ x: (x - area.x) / cellSize, y: (y - area.y) / cellSize }),
    centerOf: (column, row) => ({ x: area.x + (column + 0.5) * cellSize, y: area.y + (row + 0.5) * cellSize }),
    version: () => 0,
    readWalls(cells, close) {
      const seen = new Set<number>();
      for (const node of root.findAll({ component: 'body' })) {
        if (!isStatic(node)) continue;
        const { x, y, width, height } = node.body.bounds;
        const toCell = (value: number, start: number): number => Math.floor((value - start) / cellSize);
        const left = Math.max(toCell(x - clearance, area.x), cells.x);
        const top = Math.max(toCell(y - clearance, area.y), cells.y);
        const right = Math.min(toCell(x + width + clearance, area.x), cells.x + cells.width - 1);
        const bottom = Math.min(toCell(y + height + clearance, area.y), cells.y + cells.height - 1);
        const tilemap = node.has('tilemap') ? node.tilemap : null;
        for (let row = top; row <= bottom; row++) {
          for (let column = left; column <= right; column++) {
            const index = row * columns + column;
            if (seen.has(index)) continue;
            const centerX = area.x + (column + 0.5) * cellSize;
            const centerY = area.y + (row + 0.5) * cellSize;
            // The inside of solid tiles is empty for physics, which only knows their outline.
            const inTile = tilemap !== null && isSolidAt(tilemap, centerX, centerY);
            const filter = blockedBy === undefined ? {} : { collidesWith: blockedBy };
            if (!inTile && !physics.nodesInBox(centerX, centerY, size, size, filter).some(isStatic)) continue;
            seen.add(index);
            close(column, row);
          }
        }
      }
    },
  };
}

function isSolidAt(tilemap: Tilemap, x: number, y: number): boolean {
  const { column, row } = tilemap.cellAt(x, y);
  return tilemap.get(column, row)?.solid ?? false;
}

function fromTiles(tilemap: Tilemap): NavSource {
  let version = 0;
  tilemap.onChange(() => {
    version += 1;
  });
  const { shape } = tilemap;
  const origin = { x: 0, y: 0 };
  return {
    shape,
    area: () => tilemap.area,
    toGrid(x, y) {
      if (shape !== 'hexagonal') return tilemap.toGrid(x, y);
      const { column, row } = tilemap.cellAt(x, y);
      origin.x = column;
      origin.y = row;
      return origin;
    },
    centerOf: (column, row) => tilemap.centerOf(column, row),
    version: () => version,
    readWalls(cells, close) {
      tilemap.forEach((tile, column, row) => {
        if (tile.solid && column >= cells.x && row >= cells.y) close(column, row);
      });
    },
  };
}

/** Makes maps for finding a way. */
export const Navigation = Object.freeze({
  /** Makes a map from the static bodies of the running scene. */
  createGrid(options: NavGridOptions): NavGrid {
    const { current: scene } = current('Navigation').scenes;
    return new NavGrid(fromBodies(scene.root, scene.physics, options));
  },
  /** Makes a map from a tilemap. Solid tiles are in the way. It follows when tiles change. */
  fromTilemap: (tilemap: Tilemap): NavGrid => new NavGrid(fromTiles(tilemap)),
  /** Makes an empty map for points of your own. */
  createPoints: (): NavPoints => new NavPoints(),
});
