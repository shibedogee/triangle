import type { Vec2 } from '../math.ts';
import { Random } from '../random.ts';
import { type Affine, apply, createAffine, copyAffine, sameAffine } from './affine.ts';
import { bakeMesh, type Walls } from './bake-mesh.ts';
import { arrayOf, type Check, integer, notNegative, number, object, optional, pair, type Place, text } from './files/check.ts';
import { MeshPaths, type MeshShape } from './mesh-paths.ts';
import { type NavMap, type PathOptions, RouteMap, type Ways } from './nav-map.ts';
import { collectWalls, rectAround } from './nav-walls.ts';
import type { NodeState } from './node-state.ts';
import type { NodeContext } from './parts.ts';
import { worldMatrix } from './transform.ts';

/** A mesh as the editor keeps it in the file. */
export interface BakedMesh extends MeshShape {
  /** Stands for everything that it was baked from, so that the editor sees when that has changed. */
  readonly from?: string;
}

export interface NavMeshDef {
  /** The corners of the area to walk in, in meters from the node. */
  readonly area: readonly (readonly [x: number, y: number])[];
  /** Keeps ways this many meters away from walls and from the edge of the area. Default 0.3. */
  readonly clearance?: number;
  /** Shapes of these categories are in the way. Only those of static bodies count. Default all. */
  readonly blockedBy?: readonly string[];
  /** The mesh that the editor has made. Without it, the game makes one when it first needs it. */
  readonly baked?: BakedMesh;
}

const checkMesh = object<BakedMesh>({
  points: arrayOf(pair(number)),
  polygons: arrayOf(arrayOf(integer(0, Infinity), 3)),
  from: optional(text),
});
const checkBaked: Check = (value, at) => {
  checkMesh(value, at);
  const { points, polygons } = value as BakedMesh;
  polygons.forEach((polygon, index) => polygon.forEach((point, corner) => {
    if (point >= points.length) at.key('polygons').index(index).index(corner).fail(`names the point ${point}, but there are only ${points.length}`);
  }));
};

export const checkNavMesh = object<NavMeshDef>({
  area: arrayOf(pair(number), 3),
  clearance: optional(notNegative),
  blockedBy: optional(arrayOf(text)),
  baked: optional(checkBaked),
});

export const CLEARANCE = 0.3;

/** A short text that is another one if anything in the way is. The order of the walls doesn't count. */
function keyOf(area: readonly Readonly<Vec2>[], { areas, lines }: Walls, clearance: number): string {
  const hashOf = (kind: number, points: readonly Readonly<Vec2>[]): number => {
    let hash = 0x811c9dc5;
    for (const value of [kind, points.length, ...points.flatMap(({ x, y }) => [x, y])]) {
      hash = Math.imul(hash ^ Math.round(value * 1000), 0x01000193);
      hash ^= hash >>> 15;
    }
    return hash;
  };
  let sum = hashOf(clearance, area);
  for (const outlines of areas) for (const points of outlines) sum = (sum + hashOf(1, points)) | 0;
  for (const { points, loop } of lines) sum = (sum + hashOf(loop ? 2 : 3, points)) | 0;
  return (sum >>> 0).toString(16).padStart(8, '0');
}

/**
 * An area to walk in, without what is in the way. It is made of a few large polygons, so ways over it
 * are found quickly, and they are straight in every direction.
 */
export class NavMesh implements NavMap {
  /** Keeps ways this many meters away from walls. Counts when it is baked. */
  clearance: number;
  /** Shapes of these categories are in the way, or null for all. Counts when it is baked. */
  blockedBy: readonly string[] | null;
  readonly #owner: NodeState;
  #area: readonly (readonly [number, number])[];
  #shape: MeshShape | null;
  #paths: MeshPaths | null = null;
  #changes = 0;
  /** Where the node was last. Ways that were found before a move are wrong after it. */
  readonly #at = createAffine();

  constructor(owner: NodeState, { area, clearance = CLEARANCE, blockedBy, baked }: NavMeshDef) {
    this.#owner = owner;
    this.#area = area;
    this.clearance = clearance;
    this.blockedBy = blockedBy ?? null;
    this.#shape = baked ?? null;
  }

  /** The corners of the area to walk in, in meters from the node. Another one counts when it is baked. */
  get area(): readonly (readonly [x: number, y: number])[] {
    return this.#area;
  }

  set area(area: readonly (readonly [x: number, y: number])[]) {
    if (area.length < 3) throw new RangeError(`The area of "${this.#owner.name}" needs at least three corners`);
    this.#area = area.map(([x, y]) => [x, y]);
  }

  /** Another number whenever the mesh has changed. */
  get changes(): number {
    this.#place();
    return this.#changes;
  }

  /** Where the node is now, and how many meters in the world make one in the node. */
  #place(): { readonly at: Readonly<Affine>; readonly scale: number } {
    const at = worldMatrix(this.#owner);
    if (!sameAffine(at, this.#at)) {
      copyAffine(this.#at, at);
      this.#changes += 1;
    }
    return { at: this.#at, scale: Math.sqrt(Math.abs(at.a * at.d - at.b * at.c)) || 1 };
  }

  #source(): { readonly area: readonly Vec2[]; readonly walls: Walls; readonly clearance: number } {
    const { at, scale } = this.#place();
    let root = this.#owner;
    while (root.parent !== null) root = root.parent;
    const area = this.#area.map(([x, y]) => ({ x, y }));
    const walls = collectWalls(root, inverseOf(at), rectAround(area), this.blockedBy);
    return { area, walls, clearance: this.clearance / scale };
  }

  /** Makes the mesh again from the static bodies that are there now, such as after a wall has fallen. */
  bake(): BakedMesh {
    const { area, walls, clearance } = this.#source();
    this.#shape = bakeMesh(area, walls, clearance);
    this.#paths = null;
    this.#changes += 1;
    return { from: keyOf(area, walls, clearance), ...this.#shape };
  }

  /** For the editor: the text that `from` would be if it was baked now. */
  get key(): string {
    const { area, walls, clearance } = this.#source();
    return keyOf(area, walls, clearance);
  }

  get #mesh(): MeshPaths {
    if (this.#shape === null) this.bake();
    return (this.#paths ??= new MeshPaths(this.#shape!));
  }

  /** The convex polygons that it is made of, in meters from the node, for `drawing.polygon`. */
  get polygons(): readonly (readonly Vec2[])[] {
    if (this.#shape === null) this.bake();
    const { points, polygons } = this.#shape!;
    return polygons.map((polygon) => polygon.map((index) => ({ x: points[index]![0], y: points[index]![1] })));
  }

  /** Whether a place in the world is on the mesh. */
  isOpen(x: number, y: number): boolean {
    const at = apply(inverseOf(this.#place().at), x, y);
    return this.#mesh.contains(at.x, at.y);
  }

  /** The place on the mesh that is nearest to one in the world, or null if the mesh is empty. */
  nearest(x: number, y: number): Vec2 | null {
    const { at } = this.#place();
    const local = apply(inverseOf(at), x, y);
    const found = this.#mesh.nearest(local.x, local.y);
    return found && apply(at, found.x, found.y);
  }

  /** Any place on the mesh, for those who wander about. Null if the mesh is empty. */
  randomPlace(): Vec2 | null {
    const { at } = this.#place();
    const found = this.#mesh.placeAt(Random.next(), Random.next());
    return found && apply(at, found.x, found.y);
  }

  /**
   * The shortest way from one place in the world to another, with both ends. Who stands beside the
   * mesh is led onto it first. An end that is nearer to the mesh than the clearance, such as right
   * beside a wall, is reached as far as one gets. Null if there is no way.
   */
  findPath(fromX: number, fromY: number, toX: number, toY: number, { nearest = false }: PathOptions = {}): Vec2[] | null {
    const { at, scale } = this.#place();
    const inverse = inverseOf(at);
    const reach = this.clearance / scale;
    const path = this.#mesh.findPath(apply(inverse, fromX, fromY), apply(inverse, toX, toY), { nearest, reach });
    return path && toWorld(path, at, fromX, fromY);
  }

  /** The ways from everywhere to one place, which a whole crowd can share. */
  routesTo(x: number, y: number, _options?: PathOptions): RouteMap {
    return new RouteMap(this, [{ x, y }], (goals) => this.#waysTo(goals));
  }

  #waysTo(goals: readonly Vec2[]): Ways {
    const { scale } = this.#place();
    const at = { ...this.#at };
    const inverse = inverseOf(at);
    const ways = this.#mesh.waysTo(goals.map(({ x, y }) => apply(inverse, x, y)));
    return {
      distanceFrom: (x, y) => {
        const local = apply(inverse, x, y);
        return ways.distanceFrom(local.x, local.y) * scale;
      },
      pathFrom: (x, y) => {
        const local = apply(inverse, x, y);
        const path = ways.pathFrom(local.x, local.y);
        return path && toWorld(path, at, x, y);
      },
    };
  }
}

function toWorld(path: readonly Vec2[], at: Readonly<Affine>, fromX: number, fromY: number): Vec2[] {
  // Going there and back could move the start by a hair.
  return path.map(({ x, y }, index) => (index === 0 ? { x: fromX, y: fromY } : apply(at, x, y)));
}

/** Of a node that is scaled to nothing, the inverse takes everything to one place. */
function inverseOf({ a, b, c, d, tx, ty }: Readonly<Affine>): Affine {
  const size = a * d - b * c;
  if (size === 0) return { a: 0, b: 0, c: 0, d: 0, tx: 0, ty: 0 };
  return {
    a: d / size, b: -b / size, c: -c / size, d: a / size,
    tx: (c * ty - d * tx) / size, ty: (b * tx - a * ty) / size,
  };
}

export function makeNavMesh(def: NavMeshDef, owner: NodeState, _at: Place, _context: NodeContext): NavMesh {
  return new NavMesh(owner, def);
}
