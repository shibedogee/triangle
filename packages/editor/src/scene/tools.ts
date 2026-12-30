/** What the mouse does in the picture of the scene. */
import { batch, computed, effect, signal, type Signal } from '@preact/signals';
import { type Affine, apply, invert } from 'triangle/editor';
import type { NodeDef } from 'triangle/files';
import { changeNode, type EditNode, topmost, withKey } from '../project/nodes.ts';
import { active, dockTab, duplicateSelected, editNodes, poser, project, scene, select, selection, toast, view as settings, workspace } from '../state.ts';
import { alongLine, awayFrom, distance, isOn } from './geometry.ts';
import { bodyMatrix, outlineOf } from './overlay.ts';
import { elementOf, inheritedDef } from './prefabs.ts';
import { reset } from './simulation.ts';
import { type Box, type Point, round, stage, turnBetween, unite } from './stage.ts';
import { addPoint, pathHandles } from './path-tool.ts';
import { boneHandles, settled, startLinking, startPosing } from './bone-tool.ts';
import { charactersIn } from './bones.ts';
import { meshHandles } from './mesh-tool.ts';
import { startPainting } from './tiles.ts';

export type Tool = 'select' | 'move' | 'rotate' | 'scale' | 'paint' | 'collider' | 'path' | 'bones';
export type BoneMode = 'attach' | 'joint' | 'pose';
export type Shape = NonNullable<NodeDef['body']>['shapes'][number];

export const tool: Signal<Tool> = signal('select');
tool.subscribe((name) => { if (name === 'paint') dockTab.value = 'Tile palette'; });
/** What the Bones tool does. Null until it is chosen for the first time. */
export const boneMode: Signal<BoneMode | null> = signal(null);
/** Without a character, the first step is to make one. */
export function chooseBones(mode: BoneMode | null = null): void {
  batch(() => {
    boneMode.value = mode ?? boneMode.peek() ?? (charactersIn(scene.peek()?.nodes ?? []).length > 0 ? 'pose' : 'attach');
    tool.value = 'bones';
  });
}
/** The key of the tool goes on to its next mode. */
export function nextBones(): void {
  const modes: readonly BoneMode[] = ['attach', 'joint', 'pose'];
  chooseBones(tool.peek() === 'bones' ? modes[(modes.indexOf(boneMode.peek()!) + 1) % 3]! : null);
}
// Parts are attached to each other as the scene has them, and not as an animation shows them.
effect(() => { poser.resting.value = tool.value === 'bones' && boneMode.value !== 'pose'; });
export const hovered: Signal<string | null> = signal(null);
/** The outline of the tile under the mouse. */
export const hoveredCell: Signal<readonly Point[] | null> = signal(null);
export const band: Signal<{ readonly from: Point; readonly to: Point } | null> = signal(null);
/** Which shape of the body is being edited. */
export const shapeIndex = signal(0);
const activeId = computed(() => active.value?.id);
activeId.subscribe(() => { shapeIndex.value = 0; });

/** Called with each new place of the mouse, in meters and on the screen. */
export type Drag = (world: Point, event: PointerEvent, screen: Point) => void;

export interface Handle {
  readonly kind: 'x' | 'y' | 'move' | 'turn' | 'corner' | 'edge' | 'point' | 'bend';
  /** In meters. */
  readonly at: Point;
  /** The other end on the screen, for the arrows and the ring. */
  readonly to?: Point;
  readonly cursor: string;
  /** The one that was chosen. */
  readonly on?: boolean;
  /** An arrow that is only taken at its tip, so that the node below it can be too. */
  readonly tip?: boolean;
  readonly start: (world: Point, event: PointerEvent) => Drag;
}

/** Ctrl does the opposite of the Snap button. */
export const isSnapping = (event: { ctrlKey: boolean; metaKey: boolean }): boolean => settings.snap.peek() !== (event.ctrlKey || event.metaKey);
export const snapped = (value: number, step = settings.snapSize.peek()): number => round(Math.round(value / step) * step);

const direction = (angle: number, from: Point, length: number): Point => ({ x: from.x + length * Math.cos(angle), y: from.y + length * Math.sin(angle) });

// Moving, turning and scaling nodes

/** Moves the selected nodes. `axis` lets them move along one line only. */
export function startMoving(from: Point, axis: 'x' | 'y' | null = null): Drag {
  const { nodes } = scene.peek()!;
  const moved = topmost(nodes, selection.peek()).filter(({ id }) => !stage.isLocked(id));
  const lead = moved.find(({ id }) => id === active.peek()?.id) ?? moved[0];
  if (lead === undefined) return () => {};
  const places = moved.map((node) => {
    const { tx, ty } = stage.matrixOf(node.id);
    return { node, x: tx, y: ty, inverse: invert(stage.parentMatrixOf(node.id)) };
  });
  const { tx, ty } = stage.matrixOf(lead.id);
  const pixels = stage.display.width / stage.frame.width;
  project.peek()!.history.seal();
  return (to, event) => {
    let [dx, dy] = [axis === 'y' ? 0 : to.x - from.x, axis === 'x' ? 0 : to.y - from.y];
    if (event.shiftKey && axis === null) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
    if (isSnapping(event)) {
      if (dx !== 0) dx = snapped(tx + dx) - tx;
      if (dy !== 0) dy = snapped(ty + dy) - ty;
    }
    const view = stage.view.peek();
    editNodes(moved.length === 1 ? `Move ${lead.def.name}` : `Move ${moved.length} nodes`, (all) => places.reduce((result, { node, x, y, inverse }) => {
      if (elementOf(node) !== null) return setDef(result, node.id, (def) => shifted(node, def, dx * pixels, dy * pixels));
      // What follows a path is moved along it.
      const progress = view?.progressAt(node.id, x + dx, y + dy) ?? null;
      if (progress !== null) return setDef(result, node.id, (def) => ({ ...def, follower: { ...def.follower, progress: round(progress) } }));
      const place = inverse && apply(inverse, x + dx, y + dy);
      return place === null ? result : setDef(result, node.id, (def) => ({ ...def, position: [round(place.x), round(place.y)] }));
    }, all), 'move');
  };
}

/** An element with another place. What it holds on to stays the same. */
function shifted(node: EditNode, def: NodeDef, dx: number, dy: number): NodeDef {
  const { x = 0, y = 0 } = { ...inheritedDef(node), ...node.def };
  return { ...def, x: Math.round(x + dx), y: Math.round(y + dy) };
}

const setDef = (nodes: readonly EditNode[], id: string, change: (def: NodeDef) => NodeDef): readonly EditNode[] =>
  changeNode(nodes, id, (node) => ({ ...node, def: change(node.def) }));

function startTurning(from: Point): Drag {
  const { nodes } = scene.peek()!;
  const turned = topmost(nodes, selection.peek()).filter(({ id }) => !stage.isLocked(id));
  const { x: tx, y: ty } = stage.pivotOf(active.peek()!);
  const start = Math.atan2(from.y - ty, from.x - tx);
  project.peek()!.history.seal();
  let by = 0;
  return (to, event) => {
    by += turnBetween(start + by, Math.atan2(to.y - ty, to.x - tx));
    editNodes('Rotate', (all) => turned.reduce((result, { id, def }) => {
      const { a, b, c, d } = stage.parentMatrixOf(id);
      let angle = (def.rotation ?? 0) + (a * d - b * c < 0 ? -by : by);
      if (isSnapping(event)) angle = Math.round(angle / (Math.PI / 12)) * (Math.PI / 12);
      return setDef(result, id, (each) => withKey(each, 'rotation', settled(angle)));
    }, all), 'rotate');
  };
}

/** Turns one axis of a node and leaves the other one where it is, so that it leans over. */
function startLeaning({ id, def }: EditNode, axis: 'x' | 'y', from: Point): Drag {
  const inverse = invert(stage.parentMatrixOf(id));
  const { rotation = 0, skew = 0 } = def;
  const { tx, ty } = stage.matrixOf(id);
  if (inverse === null) return () => {};
  const { x, y } = apply(inverse, tx, ty);
  const angleOf = (world: Point): number => { const place = apply(inverse, world.x, world.y); return Math.atan2(place.y - y, place.x - x); };
  const start = angleOf(from);
  return (to, event) => {
    const by = turnBetween(start, angleOf(to));
    let lean = Math.min(Math.max(axis === 'y' ? skew + by : skew - by, -MOST_SKEW), MOST_SKEW);
    if (isSnapping(event)) lean = Math.round(lean / (Math.PI / 36)) * (Math.PI / 36);
    const angle = round(axis === 'y' ? rotation : rotation + skew - lean, 5);
    lean = round(lean, 5);
    editNodes('Skew', (all) => setDef(all, id, (each) => withKey(withKey(each, 'rotation', angle === 0 ? undefined : angle), 'skew', lean === 0 ? undefined : lean)), 'scale');
  };
}
const MOST_SKEW = (80 * Math.PI) / 180;

/** Bodies can't be scaled, so nodes with one get a larger picture instead. Alt on a side skews the node. */
function startScaling(node: EditNode, corner: Point, box: Box, at: Affine, from: Point): Drag {
  const { id, def } = node;
  const [sx, sy] = def.scale ?? [1, 1];
  const inverse = invert(at);
  project.peek()!.history.seal();
  if (inverse === null) return () => {};
  const horizontal = Math.abs(corner.x) > 1e-6;
  const vertical = Math.abs(corner.y) > 1e-6;
  const isElement = elementOf(node) !== null;
  const lean = horizontal !== vertical && !isElement && def.body === undefined ? startLeaning(node, vertical ? 'y' : 'x', from) : null;
  return (to, event, screen) => {
    if (event.altKey && lean !== null) return lean(to, event, screen);
    const { x, y } = apply(inverse, to.x, to.y);
    let fx = horizontal ? x / corner.x : 1;
    let fy = vertical ? y / corner.y : 1;
    if (horizontal && vertical && !event.shiftKey) fx = fy = Math.max(fx, fy);
    if (isSnapping(event)) {
      const step = settings.snapSize.peek() / 2;
      const [w, h] = [box.width * Math.hypot(at.a, at.b), box.height * Math.hypot(at.c, at.d)];
      if (fx === fy) fx = fy = Math.max(snapped(fx * w, step), step) / w;
      else [fx, fy] = [fx === 1 ? 1 : Math.max(snapped(fx * w, step), step) / w, fy === 1 ? 1 : Math.max(snapped(fy * h, step), step) / h];
    }
    [fx, fy] = [Math.max(fx, 0.01), Math.max(fy, 0.01)];
    if (isElement) editNodes('Resize', (all) => setDef(all, id, (each) => ({ ...each, ...(horizontal && { width: Math.round(box.width * fx) }), ...(vertical && { height: Math.round(box.height * fy) }) })), 'scale');
    else if (def.body !== undefined && def.sprite !== undefined) editNodes('Resize sprite', (all) => setDef(all, id, (each) => ({ ...each, sprite: { ...each.sprite!, size: [round(box.width * fx), round(box.height * fy)] } })), 'scale');
    else editNodes('Scale', (all) => setDef(all, id, (each) => ({ ...each, scale: [round(sx * fx), round(sy * fy)] })), 'scale');
  };
}

/** The arrows, ring or squares of the selected node. */
export function handlesOf(): Handle[] {
  const node = active.peek();
  if (node === null || stage.isLocked(node.id)) return [];
  const center = stage.pivotOf(node);
  const isElement = elementOf(node) !== null;
  const from = stage.toScreen(center);
  const arrows = (tip: boolean): Handle[] => [
    { kind: 'x', at: center, to: { x: from.x + 64, y: from.y }, tip, cursor: 'ew-resize', start: (at) => startMoving(at, 'x') },
    { kind: 'y', at: center, to: { x: from.x, y: from.y - 64 }, tip, cursor: 'ns-resize', start: (at) => startMoving(at, 'y') },
  ];
  switch (tool.peek()) {
    // Shapes of bodies have their own handles there.
    case 'select': return workspace.peek() === 'Physics' ? [] : [...arrows(true), ...(selection.peek().length === 1 ? sidesOf(node).filter(hasRoom) : [])];
    case 'move': return [...arrows(false), { kind: 'move', at: center, cursor: 'move', start: (at) => startMoving(at) }];
    case 'rotate': {
      const { a, b } = (isElement ? stage.boxOf(node.id)?.at : null) ?? stage.matrixOf(node.id);
      return [{ kind: 'turn', at: center, to: direction(Math.atan2(b, a) - Math.PI / 2, from, 46), cursor: 'grab', start: startTurning }];
    }
    case 'scale': return sidesOf(node);
    default: return [];
  }
}

/** What makes a node larger and smaller, at the corners and sides of its box. */
function sidesOf(node: EditNode): Handle[] {
  const box = stage.boxOf(node.id);
  if (box === null || (node.def.body !== undefined && node.def.sprite === undefined)) return [];
  const { rect, at } = box;
  const isElement = elementOf(node) !== null;
  const [left, top, right, bottom] = [rect.x, rect.y, rect.x + rect.width, rect.y + rect.height];
  const [middleX, middleY] = isElement ? [left + rect.width / 2, top + rect.height / 2] : [Math.min(Math.max(0, left), right), Math.min(Math.max(0, top), bottom)];
  const places: [Handle['kind'], number, number][] = [
    ['corner', left, top], ['corner', right, top], ['corner', right, bottom], ['corner', left, bottom],
    ['edge', middleX, top], ['edge', right, middleY], ['edge', middleX, bottom], ['edge', left, middleY],
  ];
  // UI elements hang on their top left corner, so only the other sides make them larger.
  return places.filter(([, x, y]) => !isElement || ((x === right || x === middleX) && (y === bottom || y === middleY)))
    .map(([kind, x, y]) => ({
      kind, at: apply(at, x, y), cursor: kind === 'corner' ? 'nwse-resize' : x === middleX ? 'ns-resize' : 'ew-resize',
      start: (from) => startScaling(node, { x: kind === 'edge' && x === middleX ? 0 : x, y: kind === 'edge' && y === middleY ? 0 : y }, rect, at, from),
    }));
}

/** Leaves out the handles of nodes that are so small on the screen that nothing of them would be left to drag. */
const hasRoom = (_handle: Handle, _index: number, all: readonly Handle[]): boolean => {
  const places = all.map(({ at }) => stage.toScreen(at));
  const across = (pick: (place: Point) => number): number => Math.max(...places.map(pick)) - Math.min(...places.map(pick));
  return Math.min(across(({ x }) => x), across(({ y }) => y)) >= 30;
};

// Shapes of bodies

/** The shapes of a node's body, with those that its prefab gives it. */
export const shapesOf = (node: EditNode): readonly Shape[] => node.def.body?.shapes ?? (inheritedDef(node).body?.shapes ?? []);

/** Changes the shapes of a body. An instance of a prefab then has its own. */
export const editShapes = (id: string, label: string, change: (shapes: readonly Shape[]) => readonly Shape[], key: string | null = null): void =>
  editNodes(label, (nodes) => changeNode(nodes, id, (node) => ({ ...node, def: { ...node.def, body: { ...node.def.body, shapes: change(shapesOf(node)) } } })), key);

export const editShape = (id: string, index: number, change: (shape: Shape) => Shape, key: string | null = null): void =>
  editShapes(id, 'Change shape', (shapes) => shapes.map((each, at) => (at === index ? change(each) : each)), key);

export const isEditingShapes = (): boolean => tool.peek() === 'collider' || workspace.peek() === 'Physics';

/** The shape that is being edited, and its node. */
function editedShape(): { readonly node: EditNode; readonly index: number; readonly shape: Shape } | null {
  const node = active.peek();
  if (node === null || !isEditingShapes()) return null;
  const shapes = shapesOf(node);
  const index = Math.min(shapeIndex.peek(), shapes.length - 1);
  return shapes[index] === undefined ? null : { node, index, shape: shapes[index] };
}

/** Chooses another shape of the same body where it is clicked. */
function chooseShape(screen: Point): boolean {
  const edited = editedShape();
  if (edited === null) return false;
  const { node, index } = edited;
  const body = bodyMatrix(stage.matrixOf(node.id));
  const has = (shape: Shape): boolean => { const { points, closed } = outlineOf(shape); return isOn(screen, points.map(({ x, y }) => stage.toScreen(apply(body, x, y))), closed); };
  const shapes = shapesOf(node);
  const at = shapes.findIndex((shape, each) => each !== index && has(shape));
  if (at < 0 || has(shapes[index]!)) return false;
  shapeIndex.value = at;
  return true;
}

/** With Alt, a drag moves a shape in its node, wherever it is taken. */
function startShifting(world: Point, screen: Point): Drag | null {
  const edited = editedShape();
  if (edited === null) return null;
  const { node: { id }, index, shape } = edited;
  const body = bodyMatrix(stage.matrixOf(id));
  const { points, closed } = outlineOf(shape);
  const corners = points.map(({ x, y }) => stage.toScreen(apply(body, x, y)));
  if (!isOn(screen, corners, closed, 8) && !shapeHandles().some(({ at }) => distance(stage.toScreen(at), screen) < 8)) return null;
  const back = invert(body)!;
  const from = apply(back, world.x, world.y);
  const [ox, oy] = shape.offset ?? [0, 0];
  project.peek()!.history.seal();
  return (to, event) => {
    const now = apply(back, to.x, to.y);
    let [x, y] = [ox + now.x - from.x, oy + now.y - from.y];
    if (event.shiftKey) Math.abs(now.x - from.x) > Math.abs(now.y - from.y) ? (y = oy) : (x = ox);
    if (isSnapping(event)) [x, y] = [snapped(x, 0.05), snapped(y, 0.05)];
    editShape(id, index, (each) => placed(each, round(x), round(y)), 'shape');
  };
}

const placed = <T extends Shape>({ offset: _offset, ...rest }: T, x: number, y: number): T => ({ ...rest, ...((x !== 0 || y !== 0) && { offset: [x, y] as const }) }) as T;

export function shapeHandles(): Handle[] {
  const edited = editedShape();
  if (edited === null) return [];
  const { node, index, shape } = edited;
  const { id } = node;
  const { offset: [ox, oy] = [0, 0], angle = 0 } = shape;
  const body = bodyMatrix(stage.matrixOf(id));
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const own: Affine = { a: cos, b: sin, c: -sin, d: cos, tx: ox, ty: oy };
  const toWorld = (x: number, y: number): Point => { const { x: bx, y: by } = apply(own, x, y); return apply(body, bx, by); };
  const [fromBody, fromOwn] = [invert(body)!, invert(own)!];
  /** A handle whose drag gets the place in the shape's own axes, and in those of the node. */
  const handle = (kind: Handle['kind'], x: number, y: number, cursor: string, drag: (own: Point, node: Point, event: PointerEvent) => Shape): Handle => ({
    kind, cursor, at: toWorld(x, y),
    start: () => {
      project.peek()!.history.seal();
      return (to, event) => {
        const inNode = apply(fromBody, to.x, to.y);
        const place = isSnapping(event) ? { x: snapped(inNode.x, 0.05), y: snapped(inNode.y, 0.05) } : { x: round(inNode.x), y: round(inNode.y) };
        editShape(id, index, () => drag(apply(fromOwn, place.x, place.y), place, event), 'shape');
      };
    },
  });
  // The Physics sheet shows the center of mass there, and Alt moves the shape.
  const center = workspace.peek() === 'Physics' ? [] : [handle('move', 0, 0, 'move', (_own, { x, y }) => ({ ...shape, offset: [x, y] }))];
  const least = (value: number): number => round(Math.max(value, 0.02));
  switch (shape.kind) {
    case 'box': {
      const [w, h] = [shape.width / 2, shape.height / 2];
      /** The opposite side stays where it is, except with Shift. */
      const side = (sx: number, sy: number): Handle => handle(sx !== 0 && sy !== 0 ? 'corner' : 'edge', sx * w, sy * h, sx !== 0 && sy !== 0 ? 'nwse-resize' : sx === 0 ? 'ns-resize' : 'ew-resize', ({ x, y }, _node, { shiftKey }) => {
        const width = sx === 0 ? shape.width : least(shiftKey ? 2 * x * sx : x * sx + w);
        const height = sy === 0 ? shape.height : least(shiftKey ? 2 * y * sy : y * sy + h);
        const middle = shiftKey ? { x: ox, y: oy } : apply(own, (sx * (width - shape.width)) / 2, (sy * (height - shape.height)) / 2);
        const { offset: _offset, ...rest } = shape;
        return { ...rest, width, height, ...((middle.x !== 0 || middle.y !== 0) && { offset: [round(middle.x), round(middle.y)] as const }) };
      });
      return [...center, side(-1, -1), side(1, -1), side(1, 1), side(-1, 1), side(0, -1), side(1, 0), side(0, 1), side(-1, 0)];
    }
    case 'circle': {
      const wide = ({ x, y }: Point): Shape => ({ ...shape, radius: least(Math.hypot(x, y)) });
      return [...center, ...([[1, 0], [0, 1], [-1, 0], [0, -1]] as const).map(([dx, dy]) => handle('edge', dx * shape.radius, dy * shape.radius, dy === 0 ? 'ew-resize' : 'ns-resize', wide))];
    }
    case 'capsule': {
      const wide = ({ x }: Point): Shape => ({ ...shape, radius: least(Math.min(Math.abs(x), shape.height / 2)) });
      const high = ({ y }: Point): Shape => ({ ...shape, height: round(Math.max(2 * Math.abs(y), 2 * shape.radius)) });
      return [
        ...center, handle('edge', 0, -shape.height / 2, 'ns-resize', high), handle('edge', shape.radius, 0, 'ew-resize', wide),
        handle('edge', 0, shape.height / 2, 'ns-resize', high), handle('edge', -shape.radius, 0, 'ew-resize', wide),
      ];
    }
    case 'polygon':
    case 'chain':
      return shape.points.map(([x, y], at) => handle('point', x, y, 'move', ({ x: px, y: py }) => ({ ...shape, points: shape.points.map((each, which) => (which === at ? [round(px), round(py)] : each)) }) as Shape));
  }
}

/** Adds a corner to a polygon or chain where its line was double-clicked, or takes one out. */
export function changeCorner(screen: Point): boolean {
  const edited = editedShape();
  if (edited === null || (edited.shape.kind !== 'polygon' && edited.shape.kind !== 'chain')) return false;
  const { node, index, shape } = edited;
  const near = shapeHandles().findIndex(({ at }) => distance(stage.toScreen(at), screen) < 9);
  const least = shape.kind === 'polygon' ? 3 : 2;
  if (near >= 0) {
    if (shape.points.length <= least) return false;
    editShape(node.id, index, () => ({ ...shape, points: shape.points.toSpliced(near, 1) }) as Shape);
    return true;
  }
  const corners = shapeHandles().map(({ at }) => stage.toScreen(at));
  const count = shape.kind === 'chain' && !shape.loop ? corners.length - 1 : corners.length;
  for (let at = 0; at < count; at++) {
    const [from, to] = [corners[at]!, corners[(at + 1) % corners.length]!];
    if (awayFrom(screen, from, to) > 8) continue;
    const along = alongLine(screen, from, to);
    const [[ax, ay], [bx, by]] = [shape.points[at]!, shape.points[(at + 1) % shape.points.length]!];
    editShape(node.id, index, () => ({ ...shape, points: shape.points.toSpliced(at + 1, 0, [round(ax + (bx - ax) * along), round(ay + (by - ay) * along)]) }) as Shape);
    return true;
  }
  return false;
}

// The mouse

export function handleAt(screen: Point): Handle | null {
  let ring: Handle | null = null;
  // Small ones lie over large ones.
  for (const handle of [...meshHandles(), ...pathHandles(), ...shapeHandles(), ...boneHandles(), ...handlesOf()].reverse()) {
    const from = stage.toScreen(handle.at);
    if (handle.to === undefined || handle.kind === 'bend' ? distance(from, screen) < 8 : distance(handle.to, screen) < 11) return handle;
    if (handle.kind === 'turn' && Math.abs(distance(from, screen) - 46) < 6) ring = handle;
    if ((handle.kind === 'x' || handle.kind === 'y') && !handle.tip && distance(from, screen) > 8 && distance(from, screen) + distance(screen, handle.to!) < 65) ring = handle;
  }
  return ring;
}

/** What to do while the button is down, and after it was let go. */
export interface Gesture { readonly move: Drag; readonly end?: (moved: boolean) => void }

export function press(screen: Point, event: PointerEvent): Gesture {
  const world = stage.toWorld(screen);
  if (tool.peek() === 'paint') return startPainting(world, event) ?? { move: () => {} };
  const shifting = event.altKey ? startShifting(world, screen) : null;
  if (shifting !== null) return { move: shifting, end: () => project.peek()?.history.seal() };
  const handle = handleAt(screen);
  if (handle !== null) return { move: handle.start(world, event), end: () => project.peek()?.history.seal() };
  const drawn = addPoint(world, screen, event);
  if (drawn !== null) return drawn;
  const add = event.shiftKey || event.ctrlKey || event.metaKey;
  if (tool.peek() === 'bones' && boneMode.peek() === 'attach') return startLinking(screen) ?? startBand(screen, add);
  const under = stage.pick(screen);
  // A selected node keeps the mouse, though another one lies over it. A click without a move then goes deeper.
  const own = under.find((id) => selection.peek().includes(id));
  if (under.length === 0) return startBand(screen, add);
  if (own === undefined) select([under[0]!], add);
  else if (add) return { move: () => {}, end: (moved) => { if (!moved) select([own], true); } };
  const isBones = tool.peek() === 'bones';
  const posing = isBones ? (boneMode.peek() === 'pose' ? startPosing(own ?? under[0]!, world, true) : () => {}) : null;
  const isPhysics = workspace.peek() === 'Physics';
  if (event.altKey && posing === null && !isPhysics) duplicateSelected();
  const drag = posing ?? (isSimulated() ? once(tellSimulated) : startMoving(world));
  let isMoving = false;
  return {
    move: (to, next, at) => {
      isMoving ||= distance(at, screen) > 4;
      if (isMoving) drag(to, next, at);
    },
    end: () => {
      project.peek()?.history.seal();
      if (isMoving || (isPhysics && chooseShape(screen))) return;
      if (own !== undefined) select([under[(under.indexOf(own) + (selection.peek().length === 1 ? 1 : 0)) % under.length]!]);
    },
  };
}

function startBand(from: Point, add: boolean): Gesture {
  const before = add ? selection.peek() : [];
  if (!add) select([]);
  return {
    move: (_world, _event, to) => {
      band.value = { from, to };
      const [start, end] = [stage.toWorld(from), stage.toWorld(to)];
      const box = unite({ ...start, width: 0, height: 0 }, { ...end, width: 0, height: 0 })!;
      const model = scene.peek()!;
      const inside = topLevel(model.nodes, model.kind === 'prefab').filter(({ id }) => {
        const bounds = stage.isLocked(id) ? null : stage.boundsOf(id);
        return bounds !== null && bounds.x < box.x + box.width && bounds.x + bounds.width > box.x && bounds.y < box.y + box.height && bounds.y + bounds.height > box.y;
      });
      selection.value = [...new Set([...before, ...inside.map(({ id }) => id)])];
      stage.draw();
    },
    end: () => { band.value = null; stage.draw(); },
  };
}

const topLevel = (nodes: readonly EditNode[], isPrefab: boolean): readonly EditNode[] => (isPrefab ? nodes[0]!.children : nodes);

/** Whether the Physics sheet has moved the bodies, so that they aren't where the scene has them. */
const isSimulated = (): boolean => (stage.view.peek()?.physicsSteps ?? 0) > 0;

/** Nodes are moved where the scene has them, and not where they fell. */
const tellSimulated = (): void => toast('info', 'The simulation has moved the bodies', 'Put them back to where the scene has them, and then move them.', { label: 'Reset', run: reset });

const once = (run: () => void): Drag => { let isDone = false; return () => { if (!isDone) run(); isDone = true; }; };

/** Moves the selected nodes with the arrow keys. */
export function nudge(x: number, y: number, far: boolean): void {
  if (selection.peek().length === 0) return;
  if (isSimulated()) return tellSimulated();
  const step = far ? 1 : settings.snap.peek() ? settings.snapSize.peek() : 1 / stage.display.perMeter;
  startMovingBy(x * step, y * step, far ? 10 : 1);
}

/** Elements move by whole pixels. */
function startMovingBy(dx: number, dy: number, pixels: number): void {
  const { nodes } = scene.peek()!;
  editNodes('Move', (all) => topmost(nodes, selection.peek()).reduce((result, node) => {
    const { id } = node;
    if (elementOf(node) !== null) return setDef(result, id, (def) => shifted(node, def, Math.sign(dx) * pixels, Math.sign(dy) * pixels));
    const { tx, ty } = stage.matrixOf(id);
    const place = stage.toLocal(id, { x: tx + dx, y: ty + dy });
    return setDef(result, id, (def) => (place === null ? def : { ...def, position: [round(place.x), round(place.y)] }));
  }, all), 'nudge');
}

