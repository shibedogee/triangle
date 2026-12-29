/** Navigation meshes in the scene: the area that they cover, and baking them. */
import { apply, invert } from 'triangle/editor';
import type { NodeDef } from 'triangle/files';
import { changeNode, type EditNode, walk } from '../project/nodes.ts';
import { active, editDef, editNodes, project, scene } from '../state.ts';
import { type Point, round, stage } from './stage.ts';
import { type Handle, isSnapping, snapped, tool } from './tools.ts';

export type MeshDef = NonNullable<NodeDef['navmesh']>;
type Pair = readonly [number, number];

/** Its description with a mesh that fits it and the walls that are there now. */
function baked(id: string, mesh: MeshDef): MeshDef {
  const { baked: _old, ...rest } = mesh;
  const made = stage.view.peek()?.bakeMesh(id, rest) ?? null;
  return made === null ? rest : { ...rest, baked: made };
}

/** Changes what a mesh is made from, and bakes it. */
export function setMesh(id: string, label: string, change: (mesh: MeshDef) => MeshDef, key: string | null = null): void {
  editDef(id, label, (def) => (def.navmesh === undefined ? def : { ...def, navmesh: baked(id, change(def.navmesh)) }), key);
}

/** The largest clearance with which there is room to walk, of some smaller ones. Null if there is no room at all. */
export function clearanceThatFits(id: string, { clearance = 0.3, ...mesh }: MeshDef): number | null {
  for (const part of [0.75, 0.5, 0.35, 0.25, 0.1, 0]) {
    const next = round(clearance * part, 2);
    if ((baked(id, { ...mesh, clearance: next }).baked?.polygons.length ?? 0) > 0) return next;
  }
  return null;
}

const meshes = (): EditNode[] => [...walk(scene.peek()?.nodes ?? [])].map(({ node }) => node).filter(({ def }) => def.navmesh !== undefined);

/** Bakes the meshes of these nodes, or all of the scene. Returns the names of the nodes. */
export function bakeMeshes(chosen: readonly EditNode[] = meshes()): string[] {
  if (chosen.length === 0) return [];
  editNodes(chosen.length === 1 ? 'Bake navigation mesh' : 'Bake navigation meshes', (nodes) => chosen.reduce(
    (result, { id }) => changeNode(result, id, (node) => ({ ...node, def: { ...node.def, navmesh: baked(id, node.def.navmesh!) } })), nodes));
  return chosen.map(({ def }) => def.name);
}

/** Bakes those of the open scene again whose walls have changed since. Returns the names of the nodes. */
export const bakeStale = (): string[] => bakeMeshes(meshes().filter(({ id }) => stage.view.peek()?.isMeshStale(id)));

/** What a new mesh of a node covers: all that the camera shows, or some meters around the node in a prefab. */
export function newMesh(id: string): MeshDef {
  const inverse = invert(stage.matrixOf(id));
  const { x, y, width, height } = stage.frame;
  const area: Pair[] = inverse === null || scene.peek()?.kind === 'prefab'
    ? [[-5, -3], [5, -3], [5, 3], [-5, 3]]
    : ([[x, y], [x + width, y], [x + width, y + height], [x, y + height]] as const).map((corner) => {
      const at = apply(inverse, ...corner);
      return [round(at.x, 3), round(at.y, 3)];
    });
  return baked(id, { area });
}

// The area

const meshOfActive = (): { readonly id: string; readonly area: MeshDef['area'] } | null => {
  const node = active.peek();
  return node?.def.navmesh === undefined || tool.peek() !== 'select' ? null : { id: node.id, area: node.def.navmesh.area };
};

const distance = (one: Point, other: Point): number => Math.hypot(one.x - other.x, one.y - other.y);
const setArea = (id: string, area: readonly Pair[], key: string | null = null): void =>
  setMesh(id, 'Change area', (mesh) => ({ ...mesh, area: area.map(([x, y]) => [round(x), round(y)]) }), key);
/** Sides that are shorter on the screen have no handle. */
const SIDE = 48;

/** The corners of the area of the selected mesh, and the middles of its sides. */
export function meshHandles(): Handle[] {
  const own = meshOfActive();
  const matrix = stage.matrixOf(own?.id ?? null);
  const inverse = invert(matrix);
  if (own === null || inverse === null) return [];
  const { id, area } = own;
  const corners = area.map(([x, y], index): Handle => ({
    kind: 'corner', at: apply(matrix, x, y), cursor: 'move',
    start: () => {
      project.peek()!.history.seal();
      return (to, event) => {
        const { x, y } = isSnapping(event) ? { x: snapped(to.x), y: snapped(to.y) } : to;
        const at = apply(inverse, x, y);
        setArea(id, area.with(index, [at.x, at.y]), 'navmesh.area');
      };
    },
  }));
  const sides = corners.flatMap(({ at: from }, index): Handle[] => {
    const next = (index + 1) % area.length;
    const to = corners[next]!.at;
    const length = distance(from, to);
    if (length * stage.scale.peek() < SIDE) return [];
    // A side only moves away from itself, so that a rectangle stays one.
    const [aside, down] = [(from.y - to.y) / length, (to.x - from.x) / length];
    const isUpright = Math.abs(aside) > Math.abs(down);
    return [{
      kind: 'edge', at: { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, cursor: isUpright ? 'ew-resize' : 'ns-resize',
      start: (start) => {
        project.peek()!.history.seal();
        return (now, event) => {
          let by = (now.x - start.x) * aside + (now.y - start.y) * down;
          if (isSnapping(event)) {
            const place = from.x * aside + from.y * down;
            by = snapped(place + by) - place;
          }
          const moved = [from, to].map(({ x, y }): Pair => { const at = apply(inverse, x + aside * by, y + down * by); return [at.x, at.y]; });
          setArea(id, area.with(index, moved[0]!).with(next, moved[1]!), 'navmesh.area');
        };
      },
    }];
  });
  // A corner lies over the middle of a side.
  return [...sides, ...corners];
}

/** Adds a corner to the area where its line was double-clicked, or takes one out. */
export function changeArea(screen: Point): boolean {
  const own = meshOfActive();
  if (own === null) return false;
  const { id, area } = own;
  const matrix = stage.matrixOf(id);
  const corners = area.map(([x, y]) => stage.toScreen(apply(matrix, x, y)));
  const near = corners.findIndex((corner) => distance(corner, screen) < 9);
  if (near >= 0) {
    if (area.length > 3) setArea(id, area.toSpliced(near, 1));
    return true;
  }
  const { index, along } = nearestSide(corners, screen, 8) ?? { index: -1, along: 0 };
  if (index < 0) return false;
  const [[ax, ay], [bx, by]] = [area[index]!, area[(index + 1) % area.length]!];
  setArea(id, area.toSpliced(index + 1, 0, [ax + (bx - ax) * along, ay + (by - ay) * along]));
  return true;
}

/** The side of a closed line that is nearest to a place, if it is nearer than `within`. */
function nearestSide(corners: readonly Point[], at: Point, within: number): { readonly index: number; readonly along: number } | null {
  let [best, least] = [null as { index: number; along: number } | null, within];
  corners.forEach((from, index) => {
    const to = corners[(index + 1) % corners.length]!;
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    const along = Math.min(Math.max(((at.x - from.x) * dx + (at.y - from.y) * dy) / (dx * dx + dy * dy || 1), 0), 1);
    const far = distance(at, { x: from.x + dx * along, y: from.y + dy * along });
    if (far < least) [best, least] = [{ index, along }, far];
  });
  return best;
}

/** Whether a place on the screen is on the line around the area of a node. */
export function isOnArea({ id, def }: EditNode, screen: Point): boolean {
  const matrix = stage.matrixOf(id);
  return def.navmesh !== undefined && nearestSide(def.navmesh.area.map(([x, y]) => stage.toScreen(apply(matrix, x, y))), screen, 6) !== null;
}
