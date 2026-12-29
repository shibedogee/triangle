/**
 * Characters that are made of separate pictures. Their bones are ordinary nodes: a hand hangs on an arm
 * because its node is below that of the arm. A character is a node that is drawn as one, with all below it.
 */
import { type Affine, apply, invert, multiply } from 'triangle/editor';
import { type EditNode, findNode, findParent } from '../project/nodes.ts';
import { elementOf, inheritedDef } from './prefabs.ts';
import { type Point, turnBetween } from './stage.ts';

/** Hidden parts, such as another mouth for later, would only be in the way. */
const isBone = (node: EditNode): boolean => elementOf(node) === null && (node.def.visible ?? inheritedDef(node).visible) !== false;
const bonesBelow = ({ children }: EditNode): EditNode[] => children.filter(isBone);

const isCharacter = (node: EditNode): boolean => (node.def.drawsAsOne ?? inheritedDef(node).drawsAsOne) === true;

/** The character that a node is or belongs to. */
export function characterAt(nodes: readonly EditNode[], id: string): EditNode | null {
  let found: EditNode | null = null;
  for (let node = findNode(nodes, id); node !== null; node = findParent(nodes, node.id)) if (isCharacter(node)) found = node;
  return found;
}

export function charactersIn(nodes: readonly EditNode[]): EditNode[] {
  return nodes.flatMap((node) => (isCharacter(node) ? [node] : charactersIn(node.children)));
}

export interface Bone {
  readonly node: EditNode;
  /** The bone that it hangs on. Null for those that hang on the character itself. */
  readonly parent: EditNode | null;
}

/** All bones of a character, from top to bottom. */
export function bonesOf(character: EditNode): Bone[] {
  const list: Bone[] = [];
  const visit = (above: EditNode, parent: EditNode | null): void => {
    for (const node of bonesBelow(above)) {
      list.push({ node, parent });
      visit(node, node);
    }
  };
  visit(character, null);
  return list;
}

/** Whether a limb goes on from one bone to the next. It ends where limbs meet, such as at the chest. */
function goesOn(from: EditNode, to: EditNode): boolean {
  const below = bonesBelow(from);
  if (below.length === 1) return true;
  const long = below.filter((each) => bonesBelow(each).length > 0);
  return long.length === 1 && long[0] === to;
}

/**
 * The bones that turn when a part of a character is dragged, at most two. `byPicture` is false for the
 * joint of the part, which only those above it can move.
 */
export function chainOf(character: EditNode, node: EditNode, byPicture: boolean): EditNode[] {
  const parentOf = (each: EditNode): EditNode | null => {
    const parent = findParent([character], each.id);
    return parent === character ? null : parent;
  };
  const withNext = (last: EditNode): EditNode[] => {
    const next = parentOf(last);
    return next !== null && goesOn(next, last) ? [next, last] : [last];
  };
  const parent = parentOf(node);
  const above = parent === null ? [] : withNext(parent);
  // A hand or a foot goes along with the limb. Other parts turn themselves.
  const isEnd = above.length === 2 && bonesBelow(node).length === 0;
  return byPicture && !isEnd ? withNext(node) : above;
}

const angleOf = ({ x, y }: Point): number => Math.atan2(y, x);
const lengthOf = ({ x, y }: Point): number => Math.hypot(x, y);
/** Without the place of the matrix. */
const turned = ({ a, b, c, d }: Affine, x: number, y: number): Point => ({ x: a * x + c * y, y: b * x + d * y });
const TINY = 1e-6;

/**
 * How far one bone, or two that hang on each other, have to turn so that a point of the last one gets to
 * a place. If that is too far away, they point there. `bones` and `parent` are where they are in the
 * world, `end` is the point as the last bone sees it, and `other` bends the limb the other way.
 */
export function reach(bones: readonly Readonly<Affine>[], parent: Readonly<Affine>, end: Point, target: Point, other: boolean): number[] {
  const [upper, lower] = bones as [Affine, Affine?];
  const [outside, inside] = [invert(parent), invert(upper)];
  const turns = bones.map(() => 0);
  if (outside === null || inside === null) return turns;
  const first = multiply(outside, upper);
  const goal = apply(outside, target.x, target.y);
  const way = { x: goal.x - first.tx, y: goal.y - first.ty };
  let tip = end;
  if (lower !== undefined) {
    const second = multiply(inside, lower);
    const joint = { x: second.tx, y: second.ty };
    const arm = turned(second, end.x, end.y);
    const [near, far] = [lengthOf(joint), lengthOf(arm)];
    if (near > TINY && far > TINY) {
      const distance = lengthOf(way) / Math.sqrt(Math.abs(first.a * first.d - first.b * first.c));
      const bent = turnBetween(angleOf(joint), angleOf(arm));
      const most = Math.acos(Math.min(Math.max((distance ** 2 - near ** 2 - far ** 2) / (2 * near * far), -1), 1));
      turns[1] = turnBetween(bent, bent < 0 !== other ? -most : most);
    }
    const [cos, sin] = [Math.cos(turns[1]!), Math.sin(turns[1]!)];
    tip = { x: joint.x + arm.x * cos - arm.y * sin, y: joint.y + arm.x * sin + arm.y * cos };
  }
  const from = turned(first, tip.x, tip.y);
  if (lengthOf(from) > TINY && lengthOf(way) > TINY) turns[0] = turnBetween(angleOf(from), angleOf(way));
  return turns;
}

/** How far something that hangs on those bones has to turn so that it looks where it did before. */
export function turnBack(bones: readonly Readonly<Affine>[], parent: Readonly<Affine>, turns: readonly number[]): number {
  const side = ({ a, b, c, d }: Readonly<Affine>): number => (a * d - b * c < 0 ? -1 : 1);
  const last = side(bones.at(-1)!);
  // Inside of something mirrored, turns go the other way round.
  return turns.reduce((sum, turn, index) => sum - turn * side(index === 0 ? parent : bones[index - 1]!) * last, 0);
}
