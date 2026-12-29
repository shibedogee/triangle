/** Shows the bones of characters in the scene, and turns them when a part is dragged. */
import { apply, invert } from 'triangle/editor';
import { changeNode, type EditNode, findNode, withKey } from '../project/nodes.ts';
import { active, editNodes, poser, project, scene, select, view as settings } from '../state.ts';
import { bonesOf, chainOf, characterAt, charactersIn, reach, turnBack } from './bones.ts';
import { inheritedDef } from './prefabs.ts';
import { type Point, round, stage, turnBetween } from './stage.ts';
import { type Drag, type Handle, startMoving, tool } from './tools.ts';

/** The characters whose bones are shown: that of the selected node, or all while the Pose tool is in use. */
export function shownCharacters(): readonly EditNode[] {
  const nodes = scene.peek()?.nodes ?? [];
  if (tool.peek() === 'pose') return charactersIn(nodes);
  const id = active.peek()?.id;
  const character = settings.bones.peek() && id !== undefined ? characterAt(nodes, id) : null;
  return character === null ? [] : [character];
}

const jointOf = (id: string): Point => { const { tx, ty } = stage.matrixOf(id); return { x: tx, y: ty }; };

/** The far end of the picture of a hand, a foot or a head. An eye, which is all around its joint, has none. */
function tipOf(id: string): Point | null {
  const box = stage.boxOf(id);
  if (box === null) return null;
  const { rect: { x, y, width, height }, at } = box;
  const sides: readonly (readonly [away: number, x: number, y: number])[] = [
    [-x, x, y + height / 2], [x + width, x + width, y + height / 2], [-y, x + width / 2, y], [y + height, x + width / 2, y + height],
  ];
  const far = sides.reduce((best, side) => (side[0] > best[0] ? side : best));
  const [near] = sides[sides.indexOf(far) ^ 1]!;
  return far[0] < 1.5 * near ? null : apply(at, far[1], far[2]);
}

export interface BoneLine {
  /** The node that turns it. */
  readonly id: string;
  readonly from: Point;
  /** The next joint, or the end of the picture. Null for one that has neither. */
  readonly to: Point | null;
}

/** On the screen. */
export function boneLines(character: EditNode): BoneLine[] {
  const bones = bonesOf(character);
  return bones.flatMap(({ node: { id } }): BoneLine[] => {
    const from = stage.toScreen(jointOf(id));
    const ends = bones.filter(({ parent }) => parent?.id === id).map(({ node }) => jointOf(node.id));
    const tip = ends.length === 0 ? tipOf(id) : null;
    if (tip !== null) ends.push(tip);
    return ends.length === 0 ? [{ id, from, to: null }] : ends.map((end) => ({ id, from, to: stage.toScreen(end) }));
  });
}

const distance = (one: Point, other: Point): number => Math.hypot(one.x - other.x, one.y - other.y);
function distanceToLine(at: Point, from: Point, to: Point): number {
  const along = ((at.x - from.x) * (to.x - from.x) + (at.y - from.y) * (to.y - from.y)) / (distance(from, to) ** 2 || 1);
  const part = Math.min(Math.max(along, 0), 1);
  return distance(at, { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part });
}

/** The nodes whose bones are at a point of the screen, the nearest first. Joints come before lines. */
export function bonesAt(screen: Point): string[] {
  const near = new Map<string, number>();
  const add = (id: string, away: number): void => void near.set(id, Math.min(away, near.get(id) ?? Infinity));
  for (const { id, from, to } of shownCharacters().flatMap(boneLines)) {
    if (distance(from, screen) < 7) add(id, distance(from, screen) - 100);
    if (to !== null && distanceToLine(screen, from, to) < 5) add(id, distanceToLine(screen, from, to));
  }
  return [...near].sort(([, a], [, b]) => a - b).map(([id]) => id);
}

/** Pixels. The handles of shorter bones would cover the character, so there are none until the view is closer. */
const SHORT = 16;

/** The joints, each of which can be dragged. */
export function poseHandles(): Handle[] {
  if (tool.peek() !== 'pose') return [];
  const long = new Set(shownCharacters().flatMap(boneLines).filter(({ from, to }) => to === null || distance(from, to) >= SHORT).map(({ id }) => id));
  return shownCharacters().flatMap(bonesOf).filter(({ node: { id } }) => (long.has(id) || active.peek()?.id === id) && !stage.isLocked(id)).map(({ node: { id } }) => ({
    kind: 'point', at: jointOf(id), cursor: 'grab', on: active.peek()?.id === id,
    start: (from) => { select([id]); return startPosing(id, from, false) ?? startMoving(from); },
  }));
}

/**
 * Drags a part of a character by its picture or its joint, and turns the bones that take it there. Null
 * for what is no part of a character, or hangs on nothing that could turn.
 */
export function startPosing(id: string, from: Point, byPicture: boolean): Drag | null {
  const nodes = scene.peek()!.nodes;
  const [character, node] = [characterAt(nodes, id), findNode(nodes, id)];
  if (character === null || node === null || node.id === character.id) return null;
  const chain = chainOf(character, node, byPicture);
  const last = chain.at(-1);
  const bones = chain.map((each) => ({ ...stage.matrixOf(each.id) }));
  const inverse = last === undefined ? null : invert(bones.at(-1)!);
  if (last === undefined || inverse === null) return null;
  // A hand moves with its joint, wherever it was gripped.
  const grip = last === node ? from : jointOf(id);
  const end = apply(inverse, grip.x, grip.y);
  const parent = { ...stage.parentMatrixOf(chain[0]!.id) };
  const angleOf = (each: EditNode): number => each.def.rotation ?? inheritedDef(each).rotation ?? 0;
  let turns = chain.map(() => 0);
  project.peek()!.history.seal();
  return (to, event) => {
    const next = reach(bones, parent, end, { x: to.x + grip.x - from.x, y: to.y + grip.y - from.y }, event.altKey);
    // More than half a turn goes on from there, and not back.
    turns = next.map((turn, index) => turns[index]! + turnBetween(turns[index]!, turn));
    const angles = chain.map((each, index) => [each, angleOf(each) + turns[index]!] as const);
    if (event.shiftKey && last !== node) angles.push([node, angleOf(node) + turnBack(bones, parent, turns)]);
    editNodes(`Pose ${node.def.name}`, (all) => angles.reduce((result, [{ id: bone }, angle]) => changeNode(result, bone, (each) => ({ ...each, def: withKey(each.def, 'rotation', settled(angle)) })), all), 'pose');
  };
}

/** An angle for the file. In an animation, more than half a turn is kept, since it says which way it goes round. */
export function settled(angle: number): number | undefined {
  const value = round(poser.now.peek() === null ? turnBetween(0, angle) : angle, 5);
  return value === 0 ? undefined : value;
}
