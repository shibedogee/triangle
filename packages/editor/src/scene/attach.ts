/** Hangs the parts of a character on each other, and says where they turn. Nothing here needs the picture of the scene. */
import { type Affine, apply, cornersOf, invert } from 'triangle/editor';
import type { NodeDef } from 'triangle/files';
import { partsOf } from '../parts.ts';
import { changeNode, contains, type EditNode, findNear, findNode, findParent, type SceneModel, walk } from '../project/nodes.ts';
import { characterAt } from './bones.ts';
import { elementOf, inheritedDef } from './prefabs.ts';
import { type Box, type Point, round } from './stage.ts';

type Nodes = readonly EditNode[];
/** A picture, and where the node that shows it is in the world. */
export interface Placed { readonly rect: Box; readonly at: Readonly<Affine> }

const wholeOf = (node: EditNode): Partial<NodeDef> => ({ ...inheritedDef(node), ...node.def });

/** The name of the layer that a node is drawn on, or undefined for the usual one. */
export function layerOf(nodes: Nodes, id: string): string | undefined {
  for (let node = findNode(nodes, id); node !== null; node = findParent(nodes, node.id)) {
    const { layer } = wholeOf(node);
    if (layer !== undefined) return layer;
  }
  return undefined;
}

/** Whether a node can be a part of a character, or hold one. Neither the scenery nor the user interface can. */
export function canBePart(node: EditNode): boolean {
  const { camera, tilemap, parallax, path, body } = wholeOf(node);
  return elementOf(node) === null && camera === undefined && tilemap === undefined && parallax === undefined && path === undefined && body?.type !== 'static';
}

/** Whether a part can hang on another node. */
export function canHold(nodes: Nodes, holder: string, part: string): boolean {
  const [one, other] = [findNode(nodes, holder), findNode(nodes, part)];
  if (one === null || other === null || contains(other, holder) || !canBePart(one) || !canBePart(other)) return false;
  return characterAt(nodes, holder) !== null || layerOf(nodes, holder) === layerOf(nodes, part);
}

/** The node that is drawn as one once something hangs on `holder`. */
export function characterFor(nodes: Nodes, kind: SceneModel['kind'], holder: string): EditNode {
  if (kind === 'prefab') return nodes[0]!;
  const known = characterAt(nodes, holder);
  if (known !== null) return known;
  const node = findNode(nodes, holder)!;
  let result = node;
  // What physics or a script pushes takes its picture along, so that is the whole character.
  for (let above: EditNode | null = node; above !== null; above = findParent(nodes, above.id)) {
    const { body, mover } = wholeOf(above);
    if (mover !== undefined || (body !== undefined && body.type !== 'static')) result = above;
  }
  return result;
}

const areaOf = (points: readonly Point[]): number => points.reduce((sum, { x, y }, index) => { const next = points[(index + 1) % points.length]!; return sum + (x * next.y - next.x * y) / 2; }, 0);
const middleOf = ({ rect, at }: Placed): Point => apply(at, rect.x + rect.width / 2, rect.y + rect.height / 2);

function centroidOf(points: readonly Point[]): Point {
  const area = areaOf(points);
  let [x, y] = [0, 0];
  points.forEach((one, index) => {
    const other = points[(index + 1) % points.length]!;
    const share = one.x * other.y - other.x * one.y;
    x += (one.x + other.x) * share;
    y += (one.y + other.y) * share;
  });
  return { x: x / (6 * area), y: y / (6 * area) };
}

/** What two shapes without dents share. */
function overlapOf(one: readonly Point[], other: readonly Point[]): Point[] {
  const side = Math.sign(areaOf(other));
  let result = [...one];
  other.forEach((from, index) => {
    const to = other[(index + 1) % other.length]!;
    const inside = ({ x, y }: Point): number => side * ((to.x - from.x) * (y - from.y) - (to.y - from.y) * (x - from.x));
    result = result.flatMap((point, at) => {
      const next = result[(at + 1) % result.length]!;
      const [here, there] = [inside(point), inside(next)];
      const kept = here >= 0 ? [point] : [];
      const part = here / (here - there);
      return here * there < 0 ? [...kept, { x: point.x + (next.x - point.x) * part, y: point.y + (next.y - point.y) * part }] : kept;
    });
  });
  return result;
}

/**
 * Where a part most likely turns: where the two pictures overlap. An arm that lies along the body or on
 * it turns at its upper end, and what lies on it as a whole turns in its middle.
 */
export function jointFor(part: Placed, holder: Placed): Point {
  const { rect, at } = part;
  const corners = cornersOf(rect, at);
  const shared = overlapOf(corners, cornersOf(holder.rect, holder.at));
  const share = Math.abs(areaOf(shared) / areaOf(corners)) || 0;
  const inverse = invert(at);
  const middle = middleOf(part);
  if (inverse === null) return middle;
  if (share < 1e-6) {
    const { x, y } = apply(inverse, ...pairOf(middleOf(holder)));
    return apply(at, Math.min(Math.max(x, rect.x), rect.x + rect.width), Math.min(Math.max(y, rect.y), rect.y + rect.height));
  }
  const [width, height] = [rect.width * Math.hypot(at.a, at.b), rect.height * Math.hypot(at.c, at.d)];
  const center = centroidOf(shared);
  if (Math.max(width, height) < 1.4 * Math.min(width, height)) return share > 0.6 ? middle : center;
  const inside = apply(inverse, center.x, center.y);
  const isUpright = height > width;
  const along = isUpright ? (2 * (inside.y - rect.y)) / rect.height - 1 : (2 * (inside.x - rect.x)) / rect.width - 1;
  if (Math.abs(along) > 0.3) return center;
  const inset = Math.min(width, height) / Math.max(width, height) / 2;
  const ends = [inset, 1 - inset].map((far) => (isUpright ? apply(at, rect.x + rect.width / 2, rect.y + rect.height * far) : apply(at, rect.x + rect.width * far, rect.y + rect.height / 2)));
  const target = middleOf(holder);
  const [one, other] = ends as [Point, Point];
  // Of an arm that is stretched out, the end at the body.
  const isLevel = Math.abs(one.y - other.y) < Math.abs(one.x - other.x);
  const rank = ({ x, y }: Point): number => (isLevel ? Math.hypot(x - target.x, y - target.y) : y);
  return rank(one) <= rank(other) ? one : other;
}
const pairOf = ({ x, y }: Point): [number, number] => [x, y];

type Pair = readonly [number, number];
const added = ([x, y]: Pair, [dx, dy]: Pair): Pair => [round(x + dx), round(y + dy)];

/**
 * Moves the joint of a node, which is its own place, and leaves its picture, its shapes and what hangs on
 * it where they are. `to` is the new place as the node sees it, and `position` the same as its parent
 * sees it. `box` is its picture, if it has one: the joint stays inside.
 */
export function moveJoint(nodes: Nodes, id: string, box: Box | null, to: Point, position: Pair): Nodes {
  const node = findNode(nodes, id);
  if (node === null) return nodes;
  const { sprite, body, position: old = [0, 0] } = node.def;
  const back: Pair = [-to.x, -to.y];
  const by: Pair = [position[0] - old[0], position[1] - old[1]];
  const within = (value: number): number => round(Math.min(Math.max(value, 0), 1));
  const result = changeNode(nodes, id, ({ def, children }) => ({
    id,
    def: {
      ...def,
      position: [round(position[0]), round(position[1])],
      ...(sprite !== undefined && box !== null && { sprite: { ...sprite, anchor: [within((to.x - box.x) / box.width), within((to.y - box.y) / box.height)] as const } }),
      ...(body !== undefined && { body: { ...body, shapes: body.shapes.map((shape) => ({ ...shape, offset: added(shape.offset ?? [0, 0], back) })) } }),
    },
    children: children.map((child) => ({ ...child, def: { ...child.def, position: added(child.def.position ?? [0, 0], back) } })),
  }));
  return moveKeys(result, (moved) => (moved.id === id ? by : findParent(nodes, moved.id)?.id === id ? back : null));
}

/** Moves the keys of all animations that say where a node is, by as much as the node was moved. */
function moveKeys(nodes: Nodes, byOf: (node: EditNode) => Pair | null): Nodes {
  let result = nodes;
  for (const { node: { id, def: { timeline } } } of walk(nodes)) {
    if (timeline?.animations === undefined) continue;
    let changed = false;
    const animations = Object.fromEntries(Object.entries(timeline.animations).map(([name, animation]) => [name, {
      ...animation,
      tracks: animation.tracks.map((track) => {
        if (!/^position(\.[xy])?$/.test(track.property)) return track;
        const target = track.node === undefined ? findNode(nodes, id) : findNear(nodes, id, track.node);
        const by = target && byOf(target);
        if (by === null) return track;
        changed = true;
        return { ...track, keys: track.keys.map((key) => ({ ...key, value: Array.isArray(key.value) ? added(key.value as unknown as Pair, by) : round((key.value as number) + by[track.property.endsWith('x') ? 0 : 1]) })) };
      }),
    }]));
    if (changed) result = changeNode(result, id, (node) => ({ ...node, def: { ...node.def, timeline: { ...timeline, animations } } }));
  }
  return result;
}

/** Whether the picture of a node can stay where it is while its joint moves. Only sprites have an anchor. */
export const canMoveJoint = ({ def }: EditNode): boolean =>
  def.prefab === undefined && !partsOf(def).some((name) => ['text', 'tilemap', 'drawing', 'light', 'particles', 'trail', 'path', 'camera', 'audio'].includes(name));
