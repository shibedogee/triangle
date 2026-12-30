/** The lines over the picture in the Physics sheet: shapes, joints, where bodies touch, and where the selected one falls. */
import { apply, type ShownBody } from 'triangle/editor';
import type { NodeDef } from 'triangle/files';
import { type EditNode, findNode, walk } from '../project/nodes.ts';
import { active, project, selection, view as settings } from '../state.ts';
import { show } from '../ui/controls.tsx';
import { BODY, bodyMatrix, drawBox, drawName, label, outlineOf, path, PIVOT, SELECT } from './overlay.ts';
import { expandedDef } from './prefabs.ts';
import { type Point, stage } from './stage.ts';
import { hovered, type Shape, shapeIndex, shapesOf } from './tools.ts';

type Context = CanvasRenderingContext2D;
type LiveJoint = ShownBody['joints'][number];

const GRAVITY = '#b79cff';
const CONTACT = '#ff6b6b';
const ASLEEP = '#8a91a3';
/** With more joints or corners than this, their marks would cover the picture. */
const MANY = 40;

/** `text` ends at `x` if it is to the left of what it is about. */
interface Label extends Point { readonly text: string; readonly color: string; readonly left?: boolean }

export function describe(shape: Shape): string {
  switch (shape.kind) {
    case 'box': return `box ${show(shape.width, 2)} × ${show(shape.height, 2)} m`;
    case 'circle': return `circle r ${show(shape.radius, 2)} m`;
    case 'capsule': return `capsule r ${show(shape.radius, 2)} m, h ${show(shape.height, 2)} m`;
    default: return `${shape.kind}, ${shape.points.length} vertices`;
  }
}

export function drawPhysics(context: Context, width: number, height: number, nodes: readonly EditNode[]): void {
  const bodies = stage.view.peek()?.bodies ?? [];
  const chosen = active.peek();
  const own = bodies.find(({ id, inside }) => id === chosen?.id && !inside);
  const isInside = ({ x, y }: Point): boolean => x > 0 && x < width && y > 0 && y < height;
  const labels: Label[] = [];
  if (settings.colliders.peek()) {
    for (const body of bodies) if (body !== own) labels.push(...drawShapes(context, body, nodes).filter(isInside));
    drawMovers(context, nodes);
  }
  if (settings.bounds.peek()) for (const { bounds: { x, y, width: across, height: down } } of bodies) {
    const [from, to] = [stage.toScreen({ x, y }), stage.toScreen({ x: x + across, y: y + down })];
    context.lineWidth = 1;
    context.strokeStyle = 'rgb(201 206 218 / .6)';
    context.strokeRect(from.x, from.y, to.x - from.x, to.y - from.y);
  }
  if (own !== undefined && chosen !== null && settings.colliders.peek()) labels.push(...drawOwn(context, own, shapesOf(chosen), expandedDef(chosen)));
  if (settings.joints.peek()) {
    const joints = bodies.flatMap(({ joints }) => joints);
    for (const joint of joints) labels.push(...drawJoint(context, joint, joints.length <= MANY / 4).filter(isInside));
  }
  if (settings.contacts.peek()) labels.push(...drawContacts(context).filter(isInside));
  for (const id of selection.peek()) {
    const node = findNode(nodes, id);
    if (node === null || bodies.some((body) => body.id === id)) continue;
    drawBox(context, id, SELECT, 1.5);
    if (node === chosen) drawName(context, node);
  }
  const taken: { readonly x: number; readonly y: number; readonly size: number }[] = [];
  for (const { text, color, left = false, ...at } of labels) {
    context.font = "11px 'JetBrains Mono', monospace";
    const size = context.measureText(text).width;
    const x = Math.min(Math.max(left ? at.x - size : at.x, 8), Math.max(width - size - 8, 8));
    const isFree = (y: number): boolean => taken.every((other) => Math.abs(other.y - y) >= 13 || x > other.x + other.size + 4 || other.x > x + size + 4);
    const y = [0, -14, 14, -28, 28].map((by) => at.y + by).find(isFree) ?? at.y;
    taken.push({ x, y, size });
    label(context, text, x, Math.min(Math.max(y, 14), height - 8), color);
  }
}

const pointsOf = (points: readonly Point[]): Point[] => points.map((point) => stage.toScreen(point));

function drawShapes(context: Context, { id, inside, outlines, type, awake }: ShownBody & { readonly id: string; readonly inside: boolean }, nodes: readonly EditNode[]): Label[] {
  const isAsleep = settings.sleeping.peek() && type === 'dynamic' && !awake;
  const node = inside ? null : findNode(nodes, id);
  const shapes = node === null ? [] : shapesOf(node);
  context.strokeStyle = selection.peek().includes(id) ? SELECT : isAsleep ? ASLEEP : BODY;
  context.lineWidth = hovered.peek() === id ? 3 : 2;
  return outlines.flatMap(({ points, trigger, kind }, index): Label[] => {
    const corners = pointsOf(points);
    path(context, corners, false);
    context.setLineDash(trigger ? [3, 4] : []);
    context.stroke();
    context.setLineDash([]);
    if (isAsleep) { context.fillStyle = 'rgb(138 145 163 / .25)'; context.fill(); }
    const shape = shapes[index];
    // Solid tiles come after the shapes of the body, and have lines of their own.
    if (kind !== 'chain' || shape?.kind !== 'chain' || shape.points.length > MANY) return [];
    drawCorners(context, corners.slice(0, shape.points.length), context.strokeStyle as string);
    const last = corners.at(-2)!;
    return shape.loop ? [] : [{ text: `${node!.def.name} · ${describe(shape)}`, x: last.x + 16, y: last.y - 8, color: BODY }];
  });
}

function drawCorners(context: Context, corners: readonly Point[], color: string): void {
  context.fillStyle = '#12141a';
  context.strokeStyle = color;
  for (const { x, y } of corners) {
    context.beginPath();
    context.arc(x, y, 5, 0, 2 * Math.PI);
    context.fill();
    context.stroke();
  }
}

/** A mover has no body, but walks along them. */
function drawMovers(context: Context, nodes: readonly EditNode[]): void {
  for (const { node } of walk(nodes)) {
    const { mover, off = [] } = node.def.prefab === undefined ? node.def : expandedDef(node);
    if (mover === undefined || off.includes('mover')) continue;
    const at = bodyMatrix(stage.matrixOf(node.id));
    const { points } = outlineOf({ kind: 'capsule', radius: mover.radius ?? 0.4, height: mover.height ?? 1.6 });
    path(context, pointsOf(points.map(({ x, y }) => apply(at, x, y))), true);
    context.lineWidth = 2;
    context.strokeStyle = selection.peek().includes(node.id) ? SELECT : BODY;
    context.stroke();
  }
}

/** The selected body: the shape that is being edited, its center of mass, and which way it falls. */
function drawOwn(context: Context, { outlines, centerOfMass, type }: ShownBody, shapes: readonly Shape[], def: NodeDef): Label[] {
  const labels: Label[] = [];
  const edited = Math.min(shapeIndex.peek(), shapes.length - 1);
  outlines.forEach(({ points, trigger }, index) => {
    const isEdited = index === edited;
    path(context, pointsOf(points), false);
    context.fillStyle = 'rgb(76 201 240 / .12)';
    if (isEdited && shapes[index]!.kind !== 'chain') context.fill();
    context.setLineDash(trigger ? [3, 4] : []);
    context.lineWidth = 2;
    context.strokeStyle = isEdited ? SELECT : BODY;
    context.stroke();
    context.setLineDash([]);
  });
  const all = pointsOf(outlines.flatMap(({ points }) => points));
  const center = stage.toScreen(centerOfMass);
  const [left, right] = [Math.min(...all.map(({ x }) => x)), Math.max(...all.map(({ x }) => x))];
  if (shapes[edited] !== undefined) labels.push({ text: describe(shapes[edited]), x: right + 16, y: center.y + 4, color: SELECT });
  if (type !== 'dynamic') return labels;

  const [gx, gy] = (project.peek()!.settings.value.peek().world?.gravity ?? [0, 9.81]).map((each) => each * (def.body?.gravityScale ?? 1)) as [number, number];
  const pull = Math.hypot(gx, gy);
  if (pull > 0) {
    const [x, y] = [gx / pull, gy / pull];
    const at = (along: number, aside = 0): Point => ({ x: center.x + x * along - y * aside, y: center.y + y * along + x * aside });
    context.strokeStyle = context.fillStyle = GRAVITY;
    context.setLineDash([4, 4]);
    path(context, [center, at(78)], false);
    context.stroke();
    context.setLineDash([]);
    path(context, [at(90), at(76, 6), at(76, -6)], true);
    context.fill();
    labels.push({ text: 'gravity', x: Math.min(left, center.x) - 12, y: at(62).y, color: GRAVITY, left: true });
  }
  context.strokeStyle = PIVOT;
  context.lineWidth = 2;
  context.beginPath();
  context.arc(center.x, center.y, 7, 0, 2 * Math.PI);
  context.moveTo(center.x - 12, center.y); context.lineTo(center.x + 12, center.y);
  context.moveTo(center.x, center.y - 12); context.lineTo(center.x, center.y + 12);
  context.stroke();
  labels.push({ text: 'center of mass', x: left - 12, y: center.y + 4, color: PIVOT, left: true });
  return labels;
}

const degrees = (angle: number): string => `${Math.round((angle * 180) / Math.PI)}°`;

/** What kind of joint it is and how far it goes, such as `revolute joint ±35°`. */
export function describeJoint({ kind, limits, length }: Pick<LiveJoint, 'kind' | 'limits' | 'length'>): string {
  const name = `${kind} joint`;
  if (limits === null) return kind === 'distance' ? `${name} ${show(length, 2)} m` : name;
  const [min, max] = limits;
  const words = (value: number): string => (kind === 'revolute' ? degrees(value) : `${show(value, 2)} m`);
  return Math.abs(min + max) < 1e-6 ? `${name} ±${words(max)}` : `${name} ${words(min)} to ${words(max)}`;
}

function drawJoint(context: Context, joint: LiveJoint, hasLabel: boolean): Label[] {
  const { a, b, ends, kind, limits, value } = joint;
  const [one, other] = pointsOf(ends) as [Point, Point];
  const [centerA, centerB] = [stage.toScreen(a.body.centerOfMass), b === null ? null : stage.toScreen(b.body.centerOfMass)];
  const isApart = Math.hypot(one.x - other.x, one.y - other.y) > 6;
  context.strokeStyle = PIVOT;
  context.fillStyle = '#12141a';
  context.lineWidth = 2;
  context.setLineDash([6, 5]);
  for (const line of [[one, centerA], ...(centerB === null ? [] : [[other, centerB]]), ...(isApart ? [[one, other]] : [])]) {
    path(context, line, false);
    context.stroke();
  }
  context.setLineDash([]);
  if (kind === 'revolute' && limits !== null) {
    // The angle is that of `b` as seen from `a`, and without `b` that of `a`. The arc is where the one goes that can move.
    const isB = b !== null && (b.body.type === 'dynamic' || a.body.type !== 'dynamic');
    const [center, { rotation }] = isB ? [centerB!, b.body] : [centerA, a.body];
    const [dx, dy] = [center.x - other.x, center.y - other.y];
    const facing = Math.hypot(dx, dy) > 12 ? Math.atan2(dy, dx) : rotation;
    const [from, to] = b === null || isB ? [limits[0] - value, limits[1] - value] : [value - limits[1], value - limits[0]];
    context.lineWidth = 1.5;
    context.beginPath();
    context.arc(other.x, other.y, 60, facing + from, facing + to);
    context.stroke();
    context.lineWidth = 2;
  }
  for (const { x, y } of isApart ? [one, other] : [other]) {
    context.beginPath();
    context.arc(x, y, 7, 0, 2 * Math.PI);
    context.fill();
    context.stroke();
  }
  return hasLabel ? [{ text: describeJoint(joint), x: other.x + 16, y: other.y - 4, color: PIVOT }] : [];
}

function drawContacts(context: Context): Label[] {
  const labels: Label[] = [];
  const chosen = active.peek()?.id;
  for (const { one, other, ids, points } of stage.view.peek()?.touches ?? []) {
    // The line goes into the selected body, or into the one that moves.
    const isOther = ids[1] === chosen || (ids[0] !== chosen && one.body?.type !== 'dynamic' && other.body?.type === 'dynamic');
    const turn = isOther ? -1 : 1;
    points.forEach(({ x, y, normal }, index) => {
      const at = stage.toScreen({ x, y });
      context.strokeStyle = context.fillStyle = CONTACT;
      context.lineWidth = 2;
      context.beginPath();
      context.arc(at.x, at.y, 5, 0, 2 * Math.PI);
      context.fill();
      path(context, [at, { x: at.x + normal.x * turn * 40, y: at.y + normal.y * turn * 40 }], false);
      context.stroke();
      if (index === points.length - 1 && chosen !== undefined && ids.includes(chosen)) labels.push({ text: `contact · normal ${show(normal.x * turn + 0, 2)}, ${show(normal.y * turn + 0, 2)}`, x: at.x + 12, y: at.y + 20, color: '#ff8a8a' });
    });
  }
  return labels;
}
