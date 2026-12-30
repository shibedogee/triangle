/** The lines over the scene: the grid, colliders, cameras, and the handles of the selected nodes. */
import { type Affine, apply, cornersOf } from 'triangle/editor';
import { alwaysShown, type NodeDef } from 'triangle/files';
import { brief } from '../brief.ts';
import { typeOf } from '../parts.ts';
import { rulesOf } from '../project/aspect.ts';
import { type EditNode, findNode, walk } from '../project/nodes.ts';
import { active, project, scene, selection, view as settings, workspace } from '../state.ts';
import { colorOfIcon, drawIcon } from '../ui/icons.ts';
import { meshHandles } from './mesh-tool.ts';
import { curveOf, pathHandles } from './path-tool.ts';
import { boneHandles, boneLines, link, linkLines, linkText, shownCharacters } from './bone-tool.ts';
import { drawPhysics } from './physics-overlay.ts';
import { elementOf, expandedDef } from './prefabs.ts';
import { marked, type Point, stage } from './stage.ts';
import { band, handlesOf, hovered, hoveredCell, shapeHandles, shapeIndex, tool } from './tools.ts';

type Context = CanvasRenderingContext2D;
type Shape = NonNullable<NodeDef['body']>['shapes'][number];

export const SELECT = '#4cc9f0';
export const BODY = '#5bd68a';
const CAMERA = '#b79cff';
export const PIVOT = '#ffb224';
const LINE = '#ff9ec4';
const BONE = '#f1f3f8';
const MESH = '#2dd4bf';

export const path = (context: Context, points: readonly Point[], closed: boolean): void => {
  context.beginPath();
  points.forEach(({ x, y }, index) => (index === 0 ? context.moveTo(x, y) : context.lineTo(x, y)));
  if (closed) context.closePath();
};

/** The outline of a shape in meters from its node. */
export function outlineOf(shape: Shape): { readonly points: Point[]; readonly closed: boolean } {
  const { offset: [ox, oy] = [0, 0], angle = 0 } = shape;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const turned = (points: readonly (readonly [number, number])[]): Point[] => points.map(([x, y]) => ({ x: ox + x * cos - y * sin, y: oy + x * sin + y * cos }));
  const arc = (x: number, y: number, radius: number, from: number, to: number): [number, number][] =>
    Array.from({ length: 17 }, (_, index) => { const at = from + ((to - from) * index) / 16; return [x + radius * Math.cos(at), y + radius * Math.sin(at)]; });
  switch (shape.kind) {
    case 'box': {
      const [w, h] = [shape.width / 2, shape.height / 2];
      return { points: turned([[-w, -h], [w, -h], [w, h], [-w, h]]), closed: true };
    }
    case 'circle': return { points: turned(arc(0, 0, shape.radius, 0, 2 * Math.PI)), closed: true };
    case 'capsule': {
      const far = Math.max(shape.height / 2 - shape.radius, 0);
      return { points: turned([...arc(0, -far, shape.radius, Math.PI, 2 * Math.PI), ...arc(0, far, shape.radius, 0, Math.PI)]), closed: true };
    }
    case 'polygon': return { points: turned(shape.points), closed: true };
    case 'chain': return { points: turned(shape.points), closed: shape.loop ?? false };
  }
}

/** Bodies turn with their node but are not scaled. */
export function bodyMatrix({ a, b, tx, ty }: Readonly<Affine>): Affine {
  const size = Math.hypot(a, b) || 1;
  return { a: a / size, b: b / size, c: -b / size, d: a / size, tx, ty };
}

function drawGrid(context: Context, width: number, height: number): void {
  const scale = stage.scale.peek();
  let step = 1;
  while (step * scale < 14) step *= step.toString().startsWith('2') ? 2.5 : 2;
  while (step * scale > 160) step /= 2;
  const from = stage.toWorld({ x: 0, y: 0 });
  const to = stage.toWorld({ x: width, y: height });
  const lines = (every: number, color: string): void => {
    context.beginPath();
    for (let x = Math.ceil(from.x / every) * every; x <= to.x; x += every) { const at = Math.round(stage.toScreen({ x, y: 0 }).x) + 0.5; context.moveTo(at, 0); context.lineTo(at, height); }
    for (let y = Math.ceil(from.y / every) * every; y <= to.y; y += every) { const at = Math.round(stage.toScreen({ x: 0, y }).y) + 0.5; context.moveTo(0, at); context.lineTo(width, at); }
    context.strokeStyle = color;
    context.stroke();
  };
  context.lineWidth = 1;
  lines(step, 'rgb(255 255 255 / .045)');
  lines(step * 5, 'rgb(255 255 255 / .05)');
  const zero = stage.toScreen({ x: 0, y: 0 });
  context.strokeStyle = 'rgb(255 255 255 / .16)';
  context.beginPath();
  context.moveTo(Math.round(zero.x) + 0.5, 0); context.lineTo(Math.round(zero.x) + 0.5, height);
  context.moveTo(0, Math.round(zero.y) + 0.5); context.lineTo(width, Math.round(zero.y) + 0.5);
  context.stroke();
}

export function label(context: Context, text: string, x: number, y: number, color: string): void {
  context.font = "11px 'JetBrains Mono', monospace";
  context.lineWidth = 3;
  context.strokeStyle = 'rgb(18 20 26 / .8)';
  context.strokeText(text, x, y);
  context.fillStyle = color;
  context.fillText(text, x, y);
}

/** They look like the shape of a body that doesn't move. */
function drawSolidTiles(context: Context, id: string): void {
  context.beginPath();
  for (const { x1, y1, x2, y2 } of stage.view.peek()?.solidEdgesOf(id) ?? []) {
    const [from, to] = [stage.toScreen({ x: x1, y: y1 }), stage.toScreen({ x: x2, y: y2 })];
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
  }
  context.setLineDash([5, 4]);
  context.lineWidth = 1.3;
  context.strokeStyle = BODY;
  context.stroke();
  context.setLineDash([]);
}

function drawBodies(context: Context, nodes: readonly EditNode[]): void {
  const chosen = active.peek();
  const isEditing = tool.peek() === 'collider';
  for (const { node } of walk(nodes)) {
    const isActive = node === chosen;
    const { off = [], ...def } = node.def.prefab === undefined ? node.def : expandedDef(node);
    const [body, mover] = [off.includes('body') ? undefined : def.body, off.includes('mover') ? undefined : def.mover];
    if (!settings.colliders.peek() && !(isActive && isEditing)) continue;
    drawSolidTiles(context, node.id);
    const at = bodyMatrix(stage.matrixOf(node.id));
    const shapes: Shape[] = [...(body?.shapes ?? [])];
    if (mover !== undefined) shapes.push({ kind: 'capsule', radius: mover.radius ?? 0.4, height: mover.height ?? 1.6 });
    shapes.forEach((shape, index) => {
      if (shape === undefined) return;
      const { points, closed } = outlineOf(shape);
      path(context, points.map(({ x, y }) => stage.toScreen(apply(at, x, y))), closed);
      const isOpen = isActive && isEditing && index === shapeIndex.peek();
      if (isOpen) {
        context.fillStyle = 'rgb(76 201 240 / .12)';
        if (closed) context.fill();
      }
      context.setLineDash(shape.trigger ? [2, 3] : body?.type === 'static' ? [5, 4] : []);
      context.lineWidth = isOpen ? 2 : 1.3;
      context.strokeStyle = isOpen ? SELECT : BODY;
      context.stroke();
      context.setLineDash([]);
    });
  }
}

function drawCamera(context: Context, node: EditNode): void {
  const frame = stage.frameOf(node);
  const { x, y, width, height } = frame;
  const texture = node.def.camera!.texture;
  const from = stage.toScreen({ x, y });
  const to = stage.toScreen({ x: x + width, y: y + height });
  const screen = texture === undefined ? stage.toScreen(stage.screenAround(frame)) : from;
  const [side, above] = [from.x - screen.x, from.y - screen.y];
  context.fillStyle = 'rgb(0 0 0 / .7)';
  // The black edges of the screen that is being tried.
  if (side > 1) for (const x of [from.x - side, to.x]) context.fillRect(x, from.y, side, to.y - from.y);
  if (above > 1) for (const y of [from.y - above, to.y]) context.fillRect(from.x, y, to.x - from.x, above);
  context.setLineDash([8, 6]);
  context.lineWidth = 1.5;
  context.strokeStyle = CAMERA;
  context.strokeRect(from.x, from.y, to.x - from.x, to.y - from.y);
  context.setLineDash([]);
  const rules = rulesOf(project.peek()?.settings.value.peek());
  if (texture === undefined && rules.aspect === 'adaptive' && rules.cropLimit > 0) {
    // What has to be seen belongs in here.
    const sure = alwaysShown(rules);
    const pixel = (to.x - from.x) / stage.display.width;
    const [across, down] = [sure.width * pixel, sure.height * pixel];
    const [left, top] = [(from.x + to.x - across) / 2, (from.y + to.y - down) / 2];
    context.setLineDash([2, 5]);
    context.lineWidth = 1;
    context.strokeRect(left, top, across, down);
    context.setLineDash([]);
    label(context, 'On every screen', left + 6, top + 14, CAMERA);
  }
  label(context, `${node.def.name} ${Number(width.toFixed(2))} × ${Number(height.toFixed(2))} m${texture === undefined ? '' : `, on the texture ${texture.name}`}`, from.x + 6, from.y - 6, CAMERA);
  const limits = node.def.camera?.limits;
  if (limits === undefined || node !== active.peek()) return;
  const start = stage.toScreen(limits);
  context.setLineDash([2, 4]);
  context.strokeRect(start.x, start.y, limits.width * stage.scale.peek(), limits.height * stage.scale.peek());
  context.setLineDash([]);
}

/** The line that others can follow, with arrows that say which way it goes. */
function drawPath(context: Context, node: EditNode): void {
  const def = node.def.path!;
  const isActive = node === active.peek();
  const at = stage.matrixOf(node.id);
  const curve = curveOf(def);
  path(context, curve.outline().map(({ x, y }) => stage.toScreen(apply(at, x, y))), false);
  context.lineWidth = isActive ? 2 : 1.3;
  context.strokeStyle = context.fillStyle = LINE;
  context.globalAlpha = isActive ? 1 : 0.7;
  context.stroke();
  const size = curve.length * Math.hypot(at.a, at.b) * stage.scale.peek();
  const arrows = Math.min(Math.floor(size / 90) + 1, 40);
  for (let index = 0; size > 30 && index < arrows; index++) {
    const { x, y, dx, dy } = curve.placeAt((curve.length * (index + 0.5)) / arrows);
    const from = stage.toScreen(apply(at, x, y));
    const to = stage.toScreen(apply(at, x + dx, y + dy));
    const angle = Math.atan2(to.y - from.y, to.x - from.x);
    path(context, [0, 2.4, -2.4].map((turn) => ({ x: from.x + 6 * Math.cos(angle + turn), y: from.y + 6 * Math.sin(angle + turn) })), true);
    context.fill();
  }
  context.globalAlpha = 1;
}

/** The polygons of a navigation mesh and the area that it was made for. In another color if walls have changed since. */
function drawMesh(context: Context, node: EditNode): void {
  const { area, baked } = node.def.navmesh!;
  const isActive = node === active.peek();
  if (!isActive && !settings.navigation.peek()) return;
  const at = stage.matrixOf(node.id);
  const toScreen = ([x, y]: readonly [number, number]): Point => stage.toScreen(apply(at, x, y));
  const isStale = stage.view.peek()?.isMeshStale(node.id) ?? false;
  context.strokeStyle = context.fillStyle = isStale ? PIVOT : MESH;
  context.lineWidth = 1;
  for (const polygon of baked?.polygons ?? []) {
    path(context, polygon.map((index) => toScreen(baked!.points[index]!)), true);
    context.globalAlpha = isActive ? 0.16 : 0.09;
    context.fill();
    context.globalAlpha = isActive ? 0.6 : 0.3;
    context.stroke();
  }
  context.globalAlpha = isActive ? 1 : 0.6;
  context.setLineDash([6, 5]);
  context.lineWidth = isActive ? 1.5 : 1;
  const corners = area.map(toScreen);
  path(context, corners, true);
  context.stroke();
  context.setLineDash([]);
  context.globalAlpha = 1;
  if (isStale) {
    const [left, top] = [Math.min(...corners.map(({ x }) => x)), Math.min(...corners.map(({ y }) => y))];
    label(context, 'Walls have changed. Bake it again', Math.max(left, 0) + 8, Math.max(top, 0) + 18, PIVOT);
  }
}

function drawMark(context: Context, node: EditNode): void {
  const { def, id } = node;
  const { a, b, tx, ty } = stage.matrixOf(id);
  const { x, y } = stage.toScreen({ x: tx, y: ty });
  const { icon } = typeOf(def);
  const color = def.light?.color ?? colorOfIcon(icon);
  context.fillStyle = 'rgb(28 31 38 / .9)';
  context.strokeStyle = color;
  context.lineWidth = 1.2;
  context.beginPath();
  context.arc(x, y, 12, 0, 2 * Math.PI);
  context.fill();
  context.stroke();
  drawIcon(context, icon, x, y, def.light?.color);
  if (node !== active.peek()) return;
  if (def.light?.kind === 'directional') {
    drawRays(context, x, y, Math.atan2(b, a), color);
    return;
  }
  const radius = def.light ? (def.light.radius ?? 5) : def.audio && def.audio.spatial !== false ? (def.audio.maxDistance ?? 20) : 0;
  if (radius === 0) return;
  context.setLineDash([4, 4]);
  context.beginPath();
  context.arc(x, y, radius * stage.scale.peek(), 0, 2 * Math.PI);
  context.stroke();
  context.setLineDash([]);
}

/** Where directional light goes, which has no place of its own. */
function drawRays(context: Context, x: number, y: number, facing: number, color: string): void {
  const along = { x: Math.cos(facing), y: Math.sin(facing) };
  const at = (forward: number, aside: number): { x: number; y: number } => ({ x: x + along.x * forward - along.y * aside, y: y + along.y * forward + along.x * aside });
  context.fillStyle = color;
  for (const aside of [-18, 0, 18]) {
    path(context, [at(14, aside), at(70, aside)], false);
    context.stroke();
    path(context, [at(76, aside), at(68, aside - 4), at(68, aside + 4)], true);
    context.fill();
  }
}

/** Each bone is wide at its joint and thin at the end. */
function drawBones(context: Context, character: EditNode): void {
  const chosen = selection.peek();
  for (const { id, from, to } of boneLines(character)) {
    const isChosen = chosen.includes(id);
    let dot = 3.5;
    context.strokeStyle = context.fillStyle = isChosen ? SELECT : BONE;
    context.lineWidth = 1.2;
    if (to !== null) {
      const length = Math.hypot(to.x - from.x, to.y - from.y);
      const [x, y] = [(to.x - from.x) / (length || 1), (to.y - from.y) / (length || 1)];
      dot = Math.min(Math.max(length * 0.15, 1.5), dot);
      const [wide, along] = [Math.min(length * 0.12, 6), Math.min(length * 0.2, 12)];
      const knee = { x: from.x + x * along, y: from.y + y * along };
      path(context, [from, { x: knee.x - y * wide, y: knee.y + x * wide }, to, { x: knee.x + y * wide, y: knee.y - x * wide }], true);
      context.globalAlpha = isChosen ? 0.45 : 0.25;
      context.fill();
      context.globalAlpha = 0.9;
      context.stroke();
    }
    context.globalAlpha = 1;
    context.beginPath();
    context.arc(from.x, from.y, dot, 0, 2 * Math.PI);
    context.fill();
  }
}

/** In the Bones tool: what each part hangs on, and the line to where one is being dragged. */
function drawLinks(context: Context): void {
  context.strokeStyle = BONE;
  context.lineWidth = 1;
  context.setLineDash([3, 4]);
  for (const line of linkLines()) {
    path(context, line, false);
    context.stroke();
  }
  context.setLineDash([]);
  const now = link.peek();
  if (now === null) return;
  const { id, to, holder } = now;
  const box = stage.boxOf(id);
  const from = stage.toScreen(box === null ? stage.pivotOf(findNode(scene.peek()!.nodes, id)!) : apply(box.at, box.rect.x + box.rect.width / 2, box.rect.y + box.rect.height / 2));
  if (holder !== null) drawBox(context, holder, PIVOT, 2.5);
  context.strokeStyle = context.fillStyle = holder === null ? BONE : PIVOT;
  context.lineWidth = 2.5;
  path(context, [from, to], false);
  context.stroke();
  for (const [{ x, y }, size] of [[from, 4], [to, 6]] as const) {
    context.beginPath();
    context.arc(x, y, size, 0, 2 * Math.PI);
    context.fill();
  }
  // On a background of its own, since it is read over all kinds of pictures.
  const text = linkText(now);
  context.font = '12px Inter, sans-serif';
  const width = context.measureText(text).width + 16;
  const left = Math.min(to.x + 14, context.canvas.clientWidth - width - 4);
  const top = Math.max(to.y - 34, 4);
  context.fillStyle = 'rgb(18 20 26 / .92)';
  context.beginPath();
  context.roundRect(left, top, width, 24, 4);
  context.fill();
  context.fillStyle = '#f1f3f8';
  context.fillText(text, left + 8, top + 16);
}

export function drawBox(context: Context, id: string, color: string, width: number): void {
  const box = stage.boxOf(id);
  if (box === null) return;
  path(context, cornersOf(box.rect, box.at).map((each) => stage.toScreen(each)), true);
  context.lineWidth = width;
  context.strokeStyle = color;
  context.stroke();
}

/** The name of the selected node, to the right of it. A camera has its own. */
export function drawName(context: Context, { id, def }: EditNode): void {
  const box = stage.boxOf(id);
  if (box === null || def.camera !== undefined) return;
  const corners = cornersOf(box.rect, box.at).map((each) => stage.toScreen(each));
  label(context, brief(def.name, 40), Math.max(...corners.map(({ x }) => x)) + 10, Math.min(...corners.map(({ y }) => y)) + 14, SELECT);
}

function drawHandles(context: Context): void {
  for (const { kind, at, to, on } of [...handlesOf(), ...boneHandles(), ...shapeHandles(), ...pathHandles(), ...meshHandles()]) {
    const { x, y } = stage.toScreen(at);
    context.lineWidth = 1.5;
    if (kind === 'x' || kind === 'y') {
      const end = to!;
      const color = kind === 'x' ? '#ff6b6b' : BODY;
      const angle = Math.atan2(end.y - y, end.x - x);
      context.strokeStyle = context.fillStyle = color;
      context.lineWidth = 2;
      path(context, [{ x, y }, end], false);
      context.stroke();
      path(context, [0, 2.5, -2.5].map((turn) => ({ x: end.x + (turn === 0 ? 8 : 6) * Math.cos(angle + turn), y: end.y + (turn === 0 ? 8 : 6) * Math.sin(angle + turn) })), true);
      context.fill();
    } else if (kind === 'turn') {
      context.strokeStyle = PIVOT;
      context.beginPath();
      context.arc(x, y, 46, 0, 2 * Math.PI);
      context.stroke();
      context.fillStyle = '#12141a';
      context.beginPath();
      context.arc(to!.x, to!.y, 6, 0, 2 * Math.PI);
      context.fill();
      context.stroke();
    } else if (kind === 'move') {
      context.fillStyle = PIVOT;
      context.fillRect(x - 4, y - 4, 8, 8);
    } else {
      if (kind === 'bend') {
        context.strokeStyle = LINE;
        path(context, [{ x, y }, to!], false);
        context.stroke();
      }
      context.fillStyle = on ? LINE : '#12141a';
      context.strokeStyle = on === undefined && kind !== 'bend' ? SELECT : LINE;
      context.beginPath();
      if (kind === 'point') context.arc(x, y, 5, 0, 2 * Math.PI);
      else context.rect(x - 4, y - 4, 8, 8);
      context.fill();
      context.stroke();
    }
  }
}

export function drawOverlay(context: Context, width: number, height: number): void {
  const model = scene.peek();
  if (model === null || project.peek() === null) return;
  if (settings.grid.peek()) drawGrid(context, width, height);
  if (workspace.peek() === 'Physics') {
    drawPhysics(context, width, height, model.nodes);
    drawHandles(context);
    return drawBand(context);
  }
  for (const { node } of walk(model.nodes)) if (node.def.navmesh !== undefined) drawMesh(context, node);
  drawBodies(context, model.nodes);
  for (const { node } of walk(model.nodes)) if (node.def.camera !== undefined) drawCamera(context, node);
  for (const { node } of walk(model.nodes)) if (node.def.path !== undefined) drawPath(context, node);
  for (const node of marked(model.nodes)) drawMark(context, node);
  shownCharacters().forEach((character) => drawBones(context, character));
  const over = hovered.peek();
  if (over !== null && !selection.peek().includes(over)) drawBox(context, over, 'rgb(76 201 240 / .55)', 1);
  for (const id of selection.peek()) {
    drawBox(context, id, SELECT, 1.5);
    if (id === active.peek()?.id) drawName(context, active.peek()!);
    const { tx, ty } = stage.matrixOf(id);
    const { x, y } = stage.toScreen({ x: tx, y: ty });
    const node = findNode(model.nodes, id);
    if (node === null || elementOf(node) !== null) continue;
    if (tool.peek() === 'select') {
      context.fillStyle = PIVOT;
      context.fillRect(x - 4, y - 4, 8, 8);
      continue;
    }
    context.strokeStyle = PIVOT;
    context.lineWidth = 1.5;
    context.beginPath();
    context.moveTo(x - 5, y); context.lineTo(x + 5, y); context.moveTo(x, y - 5); context.lineTo(x, y + 5);
    context.stroke();
  }
  drawHandles(context);
  drawLinks(context);
  const cell = hoveredCell.peek();
  if (cell !== null) {
    path(context, cell.map((each) => stage.toScreen(each)), true);
    context.fillStyle = 'rgb(255 178 36 / .18)';
    context.fill();
    context.strokeStyle = PIVOT;
    context.stroke();
  }
  drawBand(context);
}

function drawBand(context: Context): void {
  const { from, to } = band.peek() ?? {};
  if (from && to) {
    context.fillStyle = 'rgb(76 201 240 / .1)';
    context.strokeStyle = SELECT;
    context.lineWidth = 1;
    context.fillRect(from.x, from.y, to.x - from.x, to.y - from.y);
    context.strokeRect(from.x, from.y, to.x - from.x, to.y - from.y);
  }
}
