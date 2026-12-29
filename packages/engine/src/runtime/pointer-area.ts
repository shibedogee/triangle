import { Rect, type Vec2 } from '../math.ts';
import type { Joint } from '../physics/types.ts';
import { type Placement, poseToLocal } from './affine.ts';
import { pictureOf, worldBounds } from './bounds.ts';
import type { Camera } from './camera.ts';
import { boolean, type Check, object, optional, rect, text } from './files/check.ts';
import type { LayerState } from './graphics.ts';
import type { Pointer } from './input/pointer.ts';
import type { Node2D } from './node.ts';
import type { NodeState } from './node-state.ts';
import type { PartHooks } from './parts.ts';
import { Signal, type Unsubscribe } from './signal.ts';
import type { Stage } from './stage.ts';
import { worldMatrix } from './transform.ts';

/** Which part of a node reacts to the pointer. */
export interface PointerAreaDef {
  /** The node's picture, its body, or a rectangle in meters around it. Default `sprite`. */
  readonly area?: 'sprite' | 'body' | Rect;
  /** Lets the player drag the node. Default false. */
  readonly draggable?: boolean;
  /** Default `pointer`, a hand. */
  readonly cursor?: string;
}

const checkArea: Check = (value, at) => {
  if (value === 'sprite' || value === 'body') return;
  if (typeof value !== 'object') at.fail('must be "sprite", "body" or a rectangle with x, y, width and height');
  rect(value, at);
};

export const checkPointerArea = object<PointerAreaDef>({
  area: optional(checkArea),
  draggable: optional(boolean),
  cursor: optional(text),
});

/** Pixels that the pointer has to go before it drags, so that a shaky click stays one. */
const DRAG_START = 4;

/** What a pointer that went down on a node does with it. */
interface Grip {
  readonly pointer: Pointer;
  readonly camera: Camera;
  /** Where the pointer went down, in pixels. */
  readonly start: Vec2;
  /** From the pointer to the node, in meters. */
  readonly offset: Vec2;
}

/**
 * Clicks, touches and drags on a node. The node that is drawn last gets them, and only that one.
 * An element of the user interface in front of it comes first.
 */
export class PointerArea implements PartHooks {
  /** False lets the pointer through to what is behind. */
  enabled = true;
  /** Lets the player drag the node. A body is pulled and not teleported. */
  draggable: boolean;
  /** A CSS cursor. */
  cursor: string;
  readonly #owner: NodeState;
  readonly #area: 'sprite' | 'body' | Rect;
  readonly #over = new Set<Pointer>();
  #grip: Grip | null = null;
  #dragging = false;
  /** Pulls a dynamic body. */
  #joint: Joint<Node2D> | null = null;

  readonly #click = new Signal<Pointer>();
  readonly #down = new Signal<Pointer>();
  readonly #up = new Signal<Pointer>();
  readonly #enter = new Signal<Pointer>();
  readonly #leave = new Signal<Pointer>();
  readonly #drop = new Signal<Pointer>();

  constructor(owner: NodeState, { area = 'sprite', draggable = false, cursor = 'pointer' }: PointerAreaDef) {
    this.#owner = owner;
    this.#area = area;
    this.draggable = draggable;
    this.cursor = cursor;
  }

  /** Whether a pointer is over it. */
  get hovered(): boolean {
    return this.#over.size > 0;
  }

  /** Whether it is being dragged. */
  get dragging(): boolean {
    return this.#dragging;
  }

  /** Called when it is pressed and let go, with the left button or a finger. */
  onClick(listener: (pointer: Pointer) => void): Unsubscribe {
    return this.#click.on(listener);
  }

  /** Called when any button or a finger goes down on it. */
  onDown(listener: (pointer: Pointer) => void): Unsubscribe {
    return this.#down.on(listener);
  }

  /** Called when the button or finger is let go, wherever that is. */
  onUp(listener: (pointer: Pointer) => void): Unsubscribe {
    return this.#up.on(listener);
  }

  /** Called when the pointer comes over it. */
  onEnter(listener: (pointer: Pointer) => void): Unsubscribe {
    return this.#enter.on(listener);
  }

  /** Called when the pointer leaves it. */
  onLeave(listener: (pointer: Pointer) => void): Unsubscribe {
    return this.#leave.on(listener);
  }

  /** Called at the end of a drag. */
  onDrop(listener: (pointer: Pointer) => void): Unsubscribe {
    return this.#drop.on(listener);
  }

  /** Whether a point in the world is on it, as the node was last drawn. */
  contains({ x, y }: Readonly<Vec2>): boolean {
    const state = this.#owner;
    if (this.#area === 'body') return state.body?.shapes.some((shape) => shape.contains(x, y)) ?? false;
    const picture = this.#area === 'sprite' ? pictureOf(state) : this.#area;
    if (picture === null) {
      // A node that only holds others together is where they are.
      const around = worldBounds(state, true);
      return around !== null && Rect.contains(around, x, y);
    }
    const inside: Placement = { x: 0, y: 0, rotation: 0 };
    return (
      poseToLocal(inside, state.drawn, { x, y, rotation: 0 }) && Rect.contains(picture, inside.x, inside.y)
    );
  }

  // For the engine

  /** The pointer comes over it. */
  begin(pointer: Pointer): void {
    this.#over.add(pointer);
    this.#enter.emit(pointer);
  }

  /** The pointer leaves it. */
  end(pointer: Pointer): void {
    if (this.#over.delete(pointer)) this.#leave.emit(pointer);
  }

  press(pointer: Pointer, camera: Camera): void {
    const { tx, ty } = worldMatrix(this.#owner);
    const at = camera.toWorld(pointer.x, pointer.y);
    this.#grip = { pointer, camera, start: { x: pointer.x, y: pointer.y }, offset: { x: tx - at.x, y: ty - at.y } };
    this.#down.emit(pointer);
  }

  /** Goes along with the pointer that holds it. Called in each frame. */
  pull(): void {
    const grip = this.#grip;
    if (grip === null) return;
    const { pointer, camera, start, offset } = grip;
    if (!this.#dragging) {
      if (!this.draggable || Math.hypot(pointer.x - start.x, pointer.y - start.y) < DRAG_START) return;
      this.#dragging = true;
    }
    const { x, y } = camera.toWorld(pointer.x, pointer.y);
    const { body, node, tree } = this.#owner;
    if (body?.alive && body.type === 'dynamic') {
      if (this.#joint?.alive) {
        this.#joint.setTarget(x, y);
      } else {
        // Where the pointer has gripped it, as seen from the body.
        const { position, rotation } = body;
        const cos = Math.cos(rotation);
        const sin = Math.sin(rotation);
        const right = worldMatrix(this.#owner).tx - offset.x - position.x;
        const down = worldMatrix(this.#owner).ty - offset.y - position.y;
        const anchorA = { x: right * cos + down * sin, y: down * cos - right * sin };
        this.#joint = tree!.world.join({ kind: 'mouse', a: body, b: null, anchorA, target: { x, y } });
      }
    } else if (!body?.alive || body.type !== 'kinematic') {
      node.setWorldPosition(x + offset.x, y + offset.y);
    }
  }

  /** A kinematic body moves there, so that it pushes others away. */
  step(dt: number): void {
    const { body } = this.#owner;
    if (!this.#dragging || this.#grip === null || !body?.alive || body.type !== 'kinematic') return;
    const { pointer, camera, offset } = this.#grip;
    const { x, y } = camera.toWorld(pointer.x, pointer.y);
    body.velocity.x = (x + offset.x - body.position.x) / dt;
    body.velocity.y = (y + offset.y - body.position.y) / dt;
  }

  /** The pointer is let go. `isOver` is false if that happens beside the node. */
  release(pointer: Pointer, isOver: boolean): void {
    const wasDragged = this.#dragging;
    this.#letGo();
    this.#up.emit(pointer);
    if (wasDragged) this.#drop.emit(pointer);
    else if (isOver && pointer.button === 0) this.#click.emit(pointer);
  }

  #letGo(): void {
    const { body } = this.#owner;
    if (this.#dragging && body?.alive && body.type === 'kinematic') Object.assign(body.velocity, { x: 0, y: 0 });
    this.#joint?.destroy();
    this.#joint = null;
    this.#grip = null;
    this.#dragging = false;
  }

  leave(): void {
    this.#letGo();
    this.#over.clear();
  }
}

export function makePointerArea(def: PointerAreaDef, owner: NodeState): PointerArea {
  return new PointerArea(owner, def);
}

interface Target {
  readonly area: PointerArea;
  readonly camera: Camera;
  readonly z: number;
  /** For layers that sort by height. */
  readonly height: number;
}

/** What follows each pointer from node to node. */
export class PointerHandler {
  readonly #over = new Map<Pointer, PointerArea>();
  readonly #held = new Map<Pointer, PointerArea>();

  /** `isCovered` says where the user interface is in front. */
  update(
    stages: readonly Stage[],
    pointers: readonly Pointer[],
    paused: boolean,
    isCovered: (x: number, y: number) => boolean,
  ): void {
    for (const pointer of [...this.#over.keys(), ...this.#held.keys()]) {
      if (!pointers.includes(pointer)) this.#forget(pointer);
    }
    for (const pointer of pointers) {
      const { x, y } = pointer;
      const found = isCovered(x, y) ? null : findTarget(stages, x, y, paused);
      const held = this.#held.get(pointer);
      held?.pull();
      // A pointer that holds a node doesn't notice the others, and one that drags it stays on it.
      const isFree = held === undefined || held === found?.area;
      const over = held?.dragging ? held : isFree ? (found?.area ?? null) : null;
      this.#move(pointer, over);
      if (pointer.pressed && held === undefined && found !== null) {
        this.#held.set(pointer, found.area);
        found.area.press(pointer, found.camera);
      }
      const holder = this.#held.get(pointer);
      if (holder !== undefined && pointer.released) {
        this.#held.delete(pointer);
        holder.release(pointer, holder === found?.area);
      }
    }
  }

  #move(pointer: Pointer, area: PointerArea | null): void {
    const before = this.#over.get(pointer) ?? null;
    if (before === area) return;
    if (area === null) this.#over.delete(pointer);
    else this.#over.set(pointer, area);
    before?.end(pointer);
    area?.begin(pointer);
  }

  #forget(pointer: Pointer): void {
    this.#held.get(pointer)?.release(pointer, false);
    this.#held.delete(pointer);
    this.#move(pointer, null);
  }

  /** What the mouse should look like, or null for what the game has set. */
  get cursor(): string | null {
    for (const each of [this.#held, this.#over]) {
      for (const [pointer, area] of each) if (pointer.kind === 'mouse') return area.cursor;
    }
    return null;
  }
}

/** The node on top at a point of the picture. */
function findTarget(stages: readonly Stage[], x: number, y: number, paused: boolean): Target | null {
  for (const stage of stages.toReversed()) {
    const camera = stage.cameras.findLast((each) => each.fills(x, y));
    if (camera === undefined) continue;
    const at = camera.toWorld(x, y);
    let best: Target | null = null;
    for (const state of stage.tree.touchable) {
      const area = state.pointer;
      if (area === null || !area.enabled || state.destroyed || (paused && !state.isUnpaused)) continue;
      const { z, layer } = placeInOrder(state);
      if (layer !== null && (!layer.visible || camera.layers?.includes(layer.name) === false)) continue;
      if (!area.contains(at)) continue;
      const height = layer?.sortBy === 'y' ? state.drawn.ty : -Infinity;
      if (best === null || z > best.z || (z === best.z && height >= best.height)) {
        best = { area, camera, z, height };
      }
    }
    if (best !== null) return best;
  }
  return null;
}

/** Works out what the draw list does: a layer sets the z, and nodes below add theirs. */
function placeInOrder(state: NodeState): { readonly z: number; readonly layer: LayerState | null } {
  let z = 0;
  for (let each: NodeState | null = state; each !== null; each = each.parent) {
    z += each.z;
    if (each.layer !== null) return { z: z + each.layer.z, layer: each.layer };
  }
  return { z, layer: null };
}
