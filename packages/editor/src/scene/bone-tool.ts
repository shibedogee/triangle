/**
 * The Bones tool: hangs the parts of a character on each other, moves their joints, and poses them.
 * The bones of characters are also shown while other tools are in use.
 */
import { signal, type Signal } from '@preact/signals';
import { apply, invert } from 'triangle/editor';
import { asDrawOrder } from 'triangle/files';
import { changeNode, type EditNode, findNode, findParent, withKey } from '../project/nodes.ts';
import { active, editDef, editNodes, poser, project, relocated, scene, select, toast, view as settings } from '../state.ts';
import { canBePart, canHold, canMoveJoint, characterFor, jointFor, layerOf, moveJoint } from './attach.ts';
import { bonesOf, chainOf, characterAt, charactersIn, reach, turnBack } from './bones.ts';
import { inheritedDef } from './prefabs.ts';
import { type Point, round, stage, turnBetween } from './stage.ts';
import { boneMode, type Drag, type Gesture, type Handle, startMoving, tool } from './tools.ts';

/** The characters whose bones are shown: that of the selected node, or all while the Bones tool is in use. */
export function shownCharacters(): readonly EditNode[] {
  const nodes = scene.peek()?.nodes ?? [];
  if (tool.peek() === 'bones') return charactersIn(nodes);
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

/**
 * The nodes whose bones are at a point of the screen, the nearest first. Joints come before lines. While
 * parts are attached, only those count that have no picture to grab.
 */
export function bonesAt(screen: Point): string[] {
  if (isAttaching()) return shownCharacters().flatMap(bonesOf).map(({ node: { id } }) => id).filter((id) => stage.boxOf(id) === null && distance(stage.toScreen(jointOf(id)), screen) < 9);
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
export function boneHandles(): Handle[] {
  if (tool.peek() !== 'bones' || isAttaching()) return [];
  const isPose = boneMode.peek() === 'pose';
  const parts = shownCharacters().flatMap((character) => [...(isPose || character.def.sprite === undefined ? [] : [character]), ...bonesOf(character).map(({ node }) => node)]).filter(({ id }) => !stage.isLocked(id));
  const handle = ({ id }: EditNode, start: (from: Point) => Drag): Handle => ({ kind: 'point', at: jointOf(id), cursor: isPose ? 'grab' : 'move', on: active.peek()?.id === id, start: (from) => { select([id]); return start(from); } });
  if (!isPose) return parts.filter(canMoveJoint).map((node) => handle(node, () => startMovingJoint(node.id)));
  const long = new Set(shownCharacters().flatMap(boneLines).filter(({ from, to }) => to === null || distance(from, to) >= SHORT).map(({ id }) => id));
  return parts.filter(({ id }) => long.has(id) || active.peek()?.id === id).map((node) => handle(node, (from) => startPosing(node.id, from, false) ?? startMoving(from)));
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

// Attaching

const isAttaching = (): boolean => tool.peek() === 'bones' && boneMode.peek() === 'attach';

/** Does something with the scene as its file says, and not as it is at a time of a timeline. */
function atRest(run: () => void): void {
  const before = poser.resting.peek();
  poser.resting.value = true;
  try {
    run();
  } finally {
    poser.resting.value = before;
  }
}

/** What is being dragged to another part, and what it would hang on there. */
export const link: Signal<{ readonly id: string; readonly to: Point; readonly holder: string | null } | null> = signal(null);

/** What a part of a character hangs on. Null for what is no part of one, and for the character itself. */
export function holderOf(id: string): EditNode | null {
  const nodes = scene.value?.nodes ?? [];
  const character = characterAt(nodes, id);
  return character === null || character.id === id ? null : findParent(nodes, id);
}

const partsAt = (screen: Point): string[] => {
  const { nodes, kind } = scene.peek()!;
  return stage.pick(screen).filter((id) => canBePart(findNode(nodes, id)!) && !(kind === 'prefab' && nodes[0]!.id === id));
};

/** On the screen, from the joint of each part to what it hangs on, where no bone shows that. */
export function linkLines(): (readonly [Point, Point])[] {
  if (!isAttaching()) return [];
  return shownCharacters().flatMap((character) => {
    const box = stage.boxOf(character.id);
    if (box === null) return [];
    const middle = stage.toScreen(apply(box.at, box.rect.x + box.rect.width / 2, box.rect.y + box.rect.height / 2));
    return bonesOf(character).filter(({ parent }) => parent === null).map(({ node: { id } }) => [stage.toScreen(jointOf(id)), middle] as const);
  });
}

/** What the user is told before letting go. */
export function linkText({ id, holder }: { readonly id: string; readonly holder: string | null }): string {
  const nodes = scene.peek()!.nodes;
  const nameOf = (node: string): string => findNode(nodes, node)?.def.name ?? '';
  const now = holderOf(id);
  if (holder !== null) return holder === now?.id ? `${nameOf(id)} hangs on ${nameOf(holder)} already` : `Hang ${nameOf(id)} on ${nameOf(holder)}`;
  return now === null || !canTakeOff(id) ? `Drag ${nameOf(id)} to the part that it hangs on` : `Take ${nameOf(id)} off ${now.def.name}`;
}

/** Drags a line from a part to the one that it hangs on. Null if there is no part at that point. */
export function startLinking(screen: Point): Gesture | null {
  const nodes = scene.peek()!.nodes;
  const id = partsAt(screen).toSorted((one, other) => Number(other === active.peek()?.id) - Number(one === active.peek()?.id))[0];
  if (id === undefined) return null;
  select([id]);
  return {
    move: (_world, _event, to) => { link.value = { id, to, holder: [...stage.pick(to, true), ...pickedCharacters(to)].find((each) => canHold(nodes, each, id)) ?? null }; },
    end: (moved) => {
      const holder = link.peek()?.holder ?? null;
      link.value = null;
      if (!moved) return;
      if (holder !== null) attach(id, holder);
      else takeOff(id);
    },
  };
}
/** Characters whose own node has no picture, by their mark in the middle. */
const pickedCharacters = (at: Point): string[] => shownCharacters().map(({ id }) => id).filter((id) => stage.boxOf(id) === null && distance(stage.toScreen(jointOf(id)), at) < 9);

/** How far a node is in front, counted from its layer. */
function depthOf(id: string): number {
  const nodes = scene.peek()!.nodes;
  let depth = 0;
  for (let node = findNode(nodes, id); node !== null; node = findParent(nodes, node.id)) {
    const { z = 0, layer } = { ...inheritedDef(node), ...node.def };
    depth += z;
    if (layer !== undefined) break;
  }
  return depth;
}

/** Hangs a part on another one, where it is now. The two become a character, if they aren't one already. */
export function attach(id: string, holder: string): void {
  atRest(() => {
    const { nodes, kind } = scene.peek()!;
    const [part, other] = [findNode(nodes, id), findNode(nodes, holder)];
    const was = characterAt(nodes, id);
    if (part === null || other === null || !canHold(nodes, holder, id) || (was !== null && was.id !== id && findParent(nodes, id)?.id === holder)) return;
    const character = characterFor(nodes, kind, holder);
    const difference = depthOf(id) - depthOf(holder);
    const isSameLayer = layerOf(nodes, id) === layerOf(nodes, holder);
    const isFront = stage.view.peek()?.isInFront(id, holder) !== false;
    const z = isFront ? (isSameLayer ? Math.max(difference, 0) : 0) : isSameLayer && difference < 0 ? difference : -1;
    const joint = newJoint(part, holder);
    editNodes(`Attach ${part.def.name}`, (all) => {
      let result = relocated(all, [findNode(all, id)!], holder, Infinity);
      result = changeNode(result, id, (node) => ({ ...node, def: withKey(withKey(asPart(node), 'layer', undefined), 'z', z === 0 ? undefined : asDrawOrder(z)) }));
      result = changeNode(result, character.id, (node) => ({ ...node, def: (node.def.drawsAsOne ?? inheritedDef(node).drawsAsOne) === true ? node.def : withKey(node.def, 'drawsAsOne', true) }));
      return joint === null ? result : moveJoint(result, id, joint.box, joint.to, joint.position);
    });
    select([id]);
    if (part.def.body !== undefined && was === null) toast('info', `${part.def.name} has a physics body`, `Physics moves it by itself in the game, so it won’t stay on ${other.def.name}.`, { label: 'Take the body out', run: () => editDef(id, 'Remove body', (def) => withKey(def, 'body', undefined)) });
  });
}

/** What was a character of its own is a part now, unless it does more than that. */
const asPart = ({ def }: EditNode): EditNode['def'] =>
  def.prefab === undefined && def.script === undefined && def.timeline === undefined && def.body === undefined ? withKey(def, 'drawsAsOne', undefined) : def;

/** Where a part turns that nobody has given a joint yet. */
function newJoint(part: EditNode, holder: string): { box: NonNullable<ReturnType<typeof stage.boxOf>>['rect']; to: Point; position: readonly [number, number] } | null {
  const [box, held] = [stage.boxOf(part.id), stage.boxOf(holder)];
  const [inPart, inHolder] = [invert(stage.matrixOf(part.id)), invert(stage.matrixOf(holder))];
  if (box === null || held === null || inPart === null || inHolder === null || part.def.sprite === undefined || !canMoveJoint(part)) return null;
  const { x, y, width, height } = box.rect;
  if (Math.abs(x + width / 2) > 1e-3 * width || Math.abs(y + height / 2) > 1e-3 * height) return null;
  const at = jointFor(box, held);
  const place = apply(inHolder, at.x, at.y);
  return { box: box.rect, to: apply(inPart, at.x, at.y), position: [place.x, place.y] };
}

/** Whether a part hangs on something that it can come off from. */
export function canTakeOff(id: string): boolean {
  const { nodes, kind } = scene.peek()!;
  const character = characterAt(nodes, id);
  if (character === null || character.id === id) return false;
  return kind !== 'prefab' || findParent(nodes, id)!.id !== nodes[0]!.id;
}

/** Takes a part off its character, with what hangs on it. In a prefab it stays below the node at the top. */
export function takeOff(id: string): void {
  atRest(() => {
    if (!canTakeOff(id)) return;
    const { nodes } = scene.peek()!;
    const character = characterAt(nodes, id)!;
    const above = findParent(nodes, character.id);
    const isTop = scene.peek()!.kind === 'prefab' && character.id === nodes[0]!.id;
    const parent = isTop ? character : above;
    const siblings = parent?.children ?? nodes;
    // Its layer was that of the character.
    const layer = findNode(nodes, id)!.def.layer ?? (isTop ? undefined : character.def.layer);
    const z = asDrawOrder(depthOf(id) - (layer === undefined && parent !== null ? depthOf(parent.id) : 0));
    editNodes(`Take ${findNode(nodes, id)!.def.name} off`, (all) => {
      const result = relocated(all, [findNode(all, id)!], parent?.id ?? null, isTop ? Infinity : siblings.findIndex((node) => node.id === character.id) + 1);
      return changeNode(changeNode(result, id, (node) => ({ ...node, def: withKey(withKey(node.def, 'layer', layer), 'z', z === 0 ? undefined : z) })),
        // The last one that is left is no character any more.
        character.id, (node) => (node.children.length === 0 && node.def.prefab === undefined ? { ...node, def: asPart(node) } : node));
    });
    select([id]);
  });
}

/** Drags the joint of a part, while its picture and all that hangs on it stay. */
function startMovingJoint(id: string): Drag {
  const { nodes } = scene.peek()!;
  const box = findNode(nodes, id)?.def.sprite === undefined ? null : (stage.boxOf(id)?.rect ?? null);
  const own = { ...stage.matrixOf(id) };
  const [inverse, outside] = [invert(own), invert(stage.parentMatrixOf(id))];
  if (inverse === null || outside === null) return () => {};
  project.peek()!.history.seal();
  return (world) => {
    let to = apply(inverse, world.x, world.y);
    if (box !== null) to = { x: Math.min(Math.max(to.x, box.x), box.x + box.width), y: Math.min(Math.max(to.y, box.y), box.y + box.height) };
    const at = apply(own, to.x, to.y);
    const place = apply(outside, at.x, at.y);
    editNodes(`Move the joint of ${findNode(nodes, id)!.def.name}`, () => moveJoint(nodes, id, box, to, [place.x, place.y]), 'joint');
  };
}

/** Everything that a part could hang on, for the list in the inspector. */
export function holdersFor(id: string): EditNode[] {
  const { nodes } = scene.peek()!;
  const all: EditNode[] = [];
  const visit = (list: readonly EditNode[]): void => { for (const node of list) { if (canHold(nodes, node.id, id) && (stage.boxOf(node.id) !== null || characterAt(nodes, node.id) !== null)) all.push(node); visit(node.children); } };
  visit(nodes);
  return all;
}
