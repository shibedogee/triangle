/**
 * Keeps nodes and bodies in the same place.
 *
 * A node without a body owns its position and rotation. When a node has a body, the body does, in
 * world space, and the node's own values are worked out from it whenever something reads them. So
 * a script never sees an old value, not even inside a contact listener.
 *
 * When a script moves a node, its body and every body below it are teleported along. When physics
 * moves a node, static bodies below it are carried along, and so are those that are out of the world
 * (`enabled` is false). Other ones go their own way.
 *
 * Shapes are never scaled or skewed: doing that to a node or a parent moves the bodies below it, but
 * their shapes stay as they are.
 */
import type { Body, Pose } from '../physics/types.ts';
import {
  type Affine,
  angleToWorld,
  compose,
  copyAffine,
  IDENTITY,
  type Placement,
  poseToLocal,
  sameAffine,
} from './affine.ts';
import type { Node2D } from './node.ts';
import type { NodeState } from './node-state.ts';
import { snapPlace } from './pixel-grid.ts';

const pose: Pose = { x: 0, y: 0, rotation: 0 };
const local: Placement = { x: 0, y: 0, rotation: 0 };

function liveBody(state: NodeState): Body<Node2D> | null {
  return state.body !== null && state.body.alive ? state.body : null;
}

/** Physics doesn't move it, so it goes along with the node above it. */
const isCarried = ({ type, enabled }: Body<Node2D>): boolean => type === 'static' || !enabled;

function composeWorld(state: NodeState, parent: Readonly<Affine>): Affine {
  compose(
    state.world,
    parent,
    state.x,
    state.y,
    state.rotation,
    state.scaleX,
    state.scaleY,
    state.skew,
  );
  return state.world;
}

function remember(state: NodeState, body: Body<Node2D>, parent: Readonly<Affine>): void {
  const { seen } = state;
  seen.x = body.position.x;
  seen.y = body.position.y;
  seen.rotation = body.rotation;
  copyAffine(seen.parent, parent);
}

/** Takes the node's position and rotation from its body, if there is anything new. */
function followBody(state: NodeState, body: Body<Node2D>, parent: Readonly<Affine>): void {
  const { seen } = state;
  const moved =
    body.position.x !== seen.x || body.position.y !== seen.y || body.rotation !== seen.rotation;
  // A carried body stays where it is inside a parent that moves, and syncBody takes it along.
  const leftBehind = !isCarried(body) && !sameAffine(seen.parent, parent);
  if (!moved && !leftBehind) return;
  remember(state, body, parent);
  poseToLocal(state, parent, seen);
}

function teleportBody(state: NodeState, body: Body<Node2D>, parent: Readonly<Affine>): void {
  body.teleport(state.world.tx, state.world.ty, angleToWorld(parent, state.rotation));
  // A body stores less precise numbers. Remembering what it made of them keeps the node's own
  // values exactly as the script set them, until the body really moves.
  remember(state, body, parent);
}

/** The node's transform in the world. Brings it and all nodes above it up to date. */
export function worldMatrix(state: NodeState): Affine {
  const parent = parentMatrix(state);
  const body = liveBody(state);
  if (body !== null) followBody(state, body, parent);
  return composeWorld(state, parent);
}

export function parentMatrix(state: NodeState): Readonly<Affine> {
  return state.parent === null ? IDENTITY : worldMatrix(state.parent);
}

export function worldRotation(state: NodeState): number {
  worldMatrix(state);
  return angleToWorld(state.parent?.world ?? IDENTITY, state.rotation);
}

/** Brings `x`, `y` and `rotation` up to date. Call it before reading them. */
export function refresh(state: NodeState): void {
  if (liveBody(state) !== null) worldMatrix(state);
}

function refreshBelow(state: NodeState): void {
  for (const child of state.children) {
    refresh(child);
    refreshBelow(child);
  }
}

function teleportBelow(state: NodeState): void {
  for (const child of state.children) {
    composeWorld(child, state.world);
    const body = liveBody(child);
    if (body !== null) teleportBody(child, body, state.world);
    teleportBelow(child);
  }
}

/**
 * Call before changing the place of a node: its position, rotation, scale, skew or parent. Bodies below
 * it have to be read while the node is still where they were simulated.
 */
export function beforeMove(state: NodeState): void {
  refresh(state);
  refreshBelow(state);
}

/** Call after the change. Takes the node's body and all bodies below it to their new places. */
export function afterMove(state: NodeState): void {
  const parent = parentMatrix(state);
  composeWorld(state, parent);
  const body = liveBody(state);
  if (body !== null) teleportBody(state, body, parent);
  teleportBelow(state);
}

function assertFinite(state: NodeState, what: string, value: number): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`The ${what} of "${state.name}" must be a finite number, not ${value}`);
  }
}

/** Moves a node inside its parent. Call `refresh` first, to pass on what doesn't change. */
export function place(state: NodeState, x: number, y: number, rotation: number): void {
  assertFinite(state, 'position', x);
  assertFinite(state, 'position', y);
  assertFinite(state, 'rotation', rotation);
  // Teleporting a body to where it already is would make it move in visible jerks.
  if (x === state.x && y === state.y && rotation === state.rotation) return;
  beforeMove(state);
  state.x = x;
  state.y = y;
  state.rotation = rotation;
  afterMove(state);
}

/** Puts a node at a place in the world, whatever its parent is. */
export function placeInWorld(state: NodeState, x: number, y: number, rotation: number): void {
  const local = { x: state.x, y: state.y, rotation: state.rotation };
  if (poseToLocal(local, parentMatrix(state), { x, y, rotation })) place(state, local.x, local.y, local.rotation);
}

/** Scales and skews a node. */
export function reshape(state: NodeState, scaleX: number, scaleY: number, skew: number): void {
  assertFinite(state, 'scale', scaleX);
  assertFinite(state, 'scale', scaleY);
  assertFinite(state, 'skew', skew);
  if (scaleX === state.scaleX && scaleY === state.scaleY && skew === state.skew) return;
  beforeMove(state);
  state.scaleX = scaleX;
  state.scaleY = scaleY;
  state.skew = skew;
  // Unlike afterMove, this leaves the node's own body alone, because it hasn't moved.
  worldMatrix(state);
  teleportBelow(state);
}

/** Call once the node's body has been made at its place in the world. */
export function adoptBody(state: NodeState, body: Body<Node2D>): void {
  state.body = body;
  remember(state, body, parentMatrix(state));
}

/** Call for each node with a body after a physics step, parents before children. */
export function syncBody(state: NodeState): void {
  const body = liveBody(state);
  if (body === null) return;
  worldMatrix(state);
  const parent = state.parent?.world ?? IDENTITY;
  if (isCarried(body) && !sameAffine(parent, state.seen.parent)) {
    teleportBody(state, body, parent);
  }
}

/**
 * Works out where to draw a node whose parent has been done: like its world transform, but with
 * moving bodies between the last two steps. `alpha` is how far, from 0 to 1.
 */
export function placeDrawn(state: NodeState, parent: Readonly<Affine>, alpha: number): Affine {
  let at: Readonly<Placement> = state;
  const body = liveBody(state);
  const moved = state.mover === null ? null : state.mover.drawnAt(alpha, worldMatrix(state));
  if (moved !== null) {
    if (poseToLocal(local, parent, { ...moved, rotation: 0 })) {
      local.rotation = state.rotation;
      at = local;
    }
  } else if (body !== null && !isCarried(body)) {
    body.interpolate(alpha, pose);
    if (poseToLocal(local, parent, pose)) at = local;
  }
  compose(state.drawn, parent, at.x, at.y, at.rotation, state.scaleX, state.scaleY, state.skew);
  return state.drawn;
}

/** The same for one node, starting at the root. With `grid`, everything is put on whole pixels on the way. */
export function drawnMatrix(state: NodeState, alpha: number, grid = 0): Affine {
  const parent = state.parent === null ? IDENTITY : drawnMatrix(state.parent, alpha, grid);
  const drawn = placeDrawn(state, parent, alpha);
  snapPlace(drawn, grid);
  return drawn;
}
