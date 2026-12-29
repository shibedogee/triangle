import type { Vec2 } from '../math.ts';
import { notNegative, object, optional, type Place, positive } from './files/check.ts';
import type { NavGrid } from './nav-grid.ts';
import type { Node2D } from './node.ts';
import type { NodeState } from './node-state.ts';
import type { NodeContext, PartHooks } from './parts.ts';
import { Signal, type Unsubscribe } from './signal.ts';

export interface AgentDef {
  /** m/s. Default 3. */
  readonly speed?: number;
  /** How near is near enough, in meters. Default 0.1. */
  readonly arriveDistance?: number;
}

export const checkAgent = object<AgentDef>({ speed: optional(positive), arriveDistance: optional(notNegative) });

/** Seconds after which it looks for a new way to a node that it chases. */
const LOOK_AGAIN = 0.25;

/**
 * Walks its node to a place by itself, around what is in the way. With a `Mover` or a body it
 * moves that, otherwise the node.
 */
export class Agent implements PartHooks {
  /** The map that it uses. Without one it goes in a straight line. */
  grid: NavGrid | null = null;
  /** m/s. */
  speed = 3;
  /** How near is near enough, in meters. */
  arriveDistance = 0.1;
  readonly #owner: NodeState;
  readonly #arrived = new Signal();
  #path: Vec2[] = [];
  #target: Node2D | null = null;
  #sinceLook = 0;
  /** Tells whoever waits for `goTo`. */
  #answer: ((arrived: boolean) => void) | null = null;

  constructor(owner: NodeState) {
    this.#owner = owner;
  }

  #findPath(x: number, y: number, nearest: boolean): Vec2[] | null {
    const from = this.#owner.node2D.worldPosition;
    const path = this.grid === null ? [from, { x, y }] : this.grid.findPath(from.x, from.y, x, y, { nearest });
    // The first point is where it stands.
    path?.shift();
    return path;
  }

  /** Goes to a place. The promise gives true on arrival, false if it can't or was sent elsewhere. */
  goTo(x: number, y: number): Promise<boolean> {
    this.stop();
    const path = this.#findPath(x, y, false);
    if (path === null) return Promise.resolve(false);
    this.#path = path;
    return new Promise((resolve) => {
      this.#answer = resolve;
    });
  }

  /** Goes after a node, and looks for a new way as it moves. Goes on until `stop`. */
  chase(target: Node2D): void {
    this.stop();
    this.#target = target;
    this.#sinceLook = LOOK_AGAIN;
  }

  /** Stays where it is. */
  stop(): void {
    if (this.moving) this.#push(0, 0, 0);
    this.#path = [];
    this.#target = null;
    this.#tell(false);
  }

  #tell(arrived: boolean): void {
    const answer = this.#answer;
    this.#answer = null;
    answer?.(arrived);
  }

  /** Whether it is on its way. */
  get moving(): boolean {
    return this.#path.length > 0;
  }

  /** The points it still has to pass. */
  get path(): readonly Readonly<Vec2>[] {
    return this.#path;
  }

  /** Called when it arrives. When it chases a node, each time it catches up with it. */
  onArrive(listener: () => void): Unsubscribe {
    return this.#arrived.on(listener);
  }

  step(dt: number): void {
    if (this.#target !== null) this.#look(dt);
    if (this.#path.length === 0) return;
    const at = this.#owner.node2D.worldPosition;
    const step = this.speed * dt;
    // Points on the way are passed once they are nearer than a step.
    while (this.#path.length > 1 && distanceTo(at, this.#path[0]!) <= Math.max(step, 0.01)) this.#path.shift();
    const next = this.#path[0]!;
    const distance = distanceTo(at, next);
    if (this.#path.length === 1 && distance <= Math.max(this.arriveDistance, 1e-3)) {
      this.#path = [];
      this.#push(0, 0, dt);
      this.#tell(true);
      this.#arrived.emit();
      return;
    }
    const speed = Math.min(this.speed, distance / dt);
    this.#push(((next.x - at.x) / distance) * speed, ((next.y - at.y) / distance) * speed, dt);
  }

  #look(dt: number): void {
    const target = this.#target!;
    if (!target.alive) {
      this.stop();
      return;
    }
    this.#sinceLook += dt;
    if (this.#sinceLook < LOOK_AGAIN) return;
    this.#sinceLook = 0;
    const { x, y } = target.worldPosition;
    const isNear = distanceTo(this.#owner.node2D.worldPosition, { x, y }) <= this.arriveDistance;
    if (isNear && !this.moving) return;
    this.#path = this.#findPath(x, y, true) ?? [];
  }

  /** Moves with this velocity for one step. */
  #push(x: number, y: number, dt: number): void {
    const { node2D: node, body, mover } = this.#owner;
    if (mover !== null) {
      if (dt > 0) mover.move({ x, y }, dt);
    } else if (body?.alive && body.type !== 'static') {
      body.velocity.x = x;
      body.velocity.y = y;
    } else if (dt > 0 && (x !== 0 || y !== 0)) {
      const at = node.worldPosition;
      node.setWorldPosition(at.x + x * dt, at.y + y * dt);
    }
  }

  leave(): void {
    this.#path = [];
    this.#target = null;
    this.#answer = null;
  }
}

function distanceTo(from: Readonly<Vec2>, to: Readonly<Vec2>): number {
  return Math.hypot(to.x - from.x, to.y - from.y);
}

export function makeAgent(def: AgentDef, owner: NodeState, _at: Place, _context: NodeContext): Agent {
  const agent = new Agent(owner);
  agent.speed = def.speed ?? 3;
  agent.arriveDistance = def.arriveDistance ?? 0.1;
  return agent;
}
