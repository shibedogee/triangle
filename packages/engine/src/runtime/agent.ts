import type { Vec2 } from '../math.ts';
import { notNegative, object, optional, type Place, positive, text } from './files/check.ts';
import type { NavMap, RouteMap } from './nav-map.ts';
import type { Node2D, SceneNode } from './node.ts';
import type { NodeState } from './node-state.ts';
import type { NodeContext, PartHooks } from './parts.ts';
import { Signal, type Unsubscribe } from './signal.ts';

export interface AgentDef {
  /** m/s. Default 3. */
  readonly speed?: number;
  /** How near is near enough, in meters. Default 0.1. */
  readonly arriveDistance?: number;
  /** The node that it goes after from the start, by its name, or by its place in the scene as in `Level/Player`. */
  readonly chase?: string;
}

export const checkAgent = object<AgentDef>({
  speed: optional(positive), arriveDistance: optional(notNegative), chase: optional(text),
});

/** Seconds after which it looks for a new way at the earliest. */
const LOOK_AGAIN = 0.25;
/** So far beside its way, in meters, it was pushed off, and looks for another one. */
const ASTRAY = 0.5;

/** What it is after: a place, a node, or wherever the routes of a crowd lead. */
type Aim =
  | { readonly kind: 'place'; readonly x: number; readonly y: number }
  | { readonly kind: 'node'; readonly node: Node2D }
  | { readonly kind: 'routes'; readonly routes: RouteMap };

let count = 0;

/**
 * Walks its node to a place by itself, around what is in the way. With a `Mover` or a body it
 * moves that, otherwise the node.
 */
export class Agent implements PartHooks {
  /**
   * The map that it uses. If it is null, it takes the navigation mesh of the scene on which it
   * stands. Without one it goes in a straight line.
   */
  map: NavMap | null = null;
  /** m/s. */
  speed = 3;
  /** How near is near enough, in meters. */
  arriveDistance = 0.1;
  readonly #owner: NodeState;
  readonly #at: Place;
  /** The name of the node to chase from the start. */
  readonly #first: string | null;
  readonly #arrived = new Signal();
  #aim: Aim | null = null;
  #path: Vec2[] = [];
  /** Where the part of the way began on which it is now. */
  #from: Vec2 = { x: 0, y: 0 };
  /** Where the way ends. Null without a way. */
  #end: Readonly<Vec2> | null = null;
  /** The state of the map in which the way was found. */
  #seen = -1;
  #sinceLook = 0;
  /** Where it was some moments ago, to see whether it gets on. */
  #was: Readonly<Vec2> = { x: 0, y: 0 };
  #sinceWas = 0;
  /** Not all agents look for a new way in the same step. */
  readonly #late = ((count += 1) * 0.618) % 1;
  /** Tells whoever waits for `goTo`. */
  #answer: ((arrived: boolean) => void) | null = null;

  constructor(owner: NodeState, at: Place, chase: string | null) {
    this.#owner = owner;
    this.#at = at;
    this.#first = chase;
  }

  link(find: (name: string) => SceneNode | null): void {
    if (this.#first === null || this.#aim !== null) return;
    const node = find(this.#first) ?? this.#at.key('chase').fail(`names the node "${this.#first}", which isn't in the scene`, undefined, { kind: 'node', name: this.#first, known: [] });
    this.#aim = { kind: 'node', node: node as Node2D };
    this.#sinceLook = LOOK_AGAIN;
  }

  /** The map for this place. */
  #mapAt({ x, y }: Readonly<Vec2>): NavMap | null {
    if (this.map !== null) return this.map;
    const meshes = this.#owner.tree?.meshes ?? [];
    if (meshes.length < 2) return meshes[0]?.navmesh ?? null;
    let best: NavMap | null = null;
    let least = Infinity;
    for (const { navmesh } of meshes) {
      const near = navmesh!.nearest(x, y);
      const distance = near === null ? Infinity : distanceTo(near, { x, y });
      if (distance < least) [best, least] = [navmesh, distance];
    }
    return best;
  }

  /** Looks for the way to what it is after. Returns false if there is none. */
  #look(): boolean {
    const aim = this.#aim!;
    const at = this.#owner.node2D.worldPosition;
    let path: Vec2[] | null;
    this.#sinceLook = 0;
    if (aim.kind === 'routes') {
      this.#seen = aim.routes.changes;
      path = aim.routes.pathFrom(at.x, at.y);
    } else {
      const to = aim.kind === 'place' ? aim : aim.node.worldPosition;
      const map = this.#mapAt(at);
      this.#seen = map?.changes ?? 0;
      path = map === null ? [at, { x: to.x, y: to.y }] : map.findPath(at.x, at.y, to.x, to.y, { nearest: aim.kind === 'node' });
    }
    // The first point is where it stands.
    this.#from = path?.shift() ?? { x: at.x, y: at.y };
    this.#path = path ?? [];
    this.#end = path?.at(-1) ?? null;
    return path !== null;
  }

  /** Goes to a place. The promise gives true on arrival, false if it can't or was sent elsewhere. */
  goTo(x: number, y: number): Promise<boolean> {
    this.stop();
    this.#aim = { kind: 'place', x, y };
    if (!this.#look()) {
      this.#aim = null;
      return Promise.resolve(false);
    }
    return new Promise((resolve) => {
      this.#answer = resolve;
    });
  }

  /** Goes after a node, and looks for a new way as it moves. Goes on until `stop`. */
  chase(target: Node2D): void {
    this.stop();
    this.#aim = { kind: 'node', node: target };
    this.#sinceLook = LOOK_AGAIN;
  }

  /**
   * Goes where these routes lead, like everyone else who shares them. When their goal moves, or it is
   * pushed away from there, it sets out again. Goes on until `stop`.
   */
  follow(routes: RouteMap): void {
    this.stop();
    this.#aim = { kind: 'routes', routes };
    this.#seen = -1;
    this.#sinceLook = LOOK_AGAIN;
  }

  /** Stays where it is. */
  stop(): void {
    if (this.moving) this.#push(0, 0, 0);
    this.#path = [];
    this.#aim = null;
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
    if (this.#aim === null) return;
    this.#lookAgain(dt);
    if (this.#path.length === 0) return;
    const at = this.#owner.node2D.worldPosition;
    const step = this.speed * dt;
    this.#squeezePast(at, dt);
    while (this.#path.length > 1 && this.#hasPassed(at, this.#path[0]!, step)) this.#from = this.#path.shift()!;
    const next = this.#path[0]!;
    const distance = distanceTo(at, next);
    if (this.#path.length === 1 && distance <= Math.max(this.arriveDistance, 1e-3)) {
      this.#path = [];
      if (this.#aim.kind === 'place') this.#aim = null;
      this.#push(0, 0, dt);
      this.#tell(true);
      this.#arrived.emit();
      return;
    }
    const speed = Math.min(this.speed, distance / dt);
    this.#push(((next.x - at.x) / distance) * speed, ((next.y - at.y) / distance) * speed, dt);
  }

  /**
   * Others can stand in the way of a point where the path turns, such as somebody who comes the other way
   * and wants to be there too. When it no longer gets on, it turns before the point.
   */
  #squeezePast(at: Readonly<Vec2>, dt: number): void {
    this.#sinceWas += dt;
    if (this.#sinceWas < LOOK_AGAIN) return;
    const isHeldUp = distanceTo(at, this.#was) < 0.1 * this.speed * this.#sinceWas;
    this.#was = { x: at.x, y: at.y };
    this.#sinceWas = 0;
    if (isHeldUp && this.#path.length > 1 && distanceTo(at, this.#path[0]!) < 2 * ASTRAY) this.#from = this.#path.shift()!;
  }

  /** Points on the way are passed once they are nearer than a step, or beside it for one that was pushed. */
  #hasPassed(at: Readonly<Vec2>, point: Readonly<Vec2>, step: number): boolean {
    const distance = distanceTo(at, point);
    if (distance <= Math.max(step, 0.01)) return true;
    const from = this.#from;
    return distance < ASTRAY / 2 && (at.x - point.x) * (point.x - from.x) + (at.y - point.y) * (point.y - from.y) > 0;
  }

  /** Looks for a new way if it is time to, and there can be another one. */
  #lookAgain(dt: number): void {
    this.#sinceLook += dt;
    if (this.#sinceLook < LOOK_AGAIN) return;
    const aim = this.#aim!;
    const at = this.#owner.node2D.worldPosition;
    if (aim.kind === 'node') {
      if (!aim.node.alive) {
        this.stop();
        return;
      }
      const isNear = distanceTo(at, aim.node.worldPosition) <= this.arriveDistance;
      const isFirst = this.#seen === -1;
      if (!isNear || this.moving) this.#look();
      if (isFirst) this.#sinceLook = this.#late * LOOK_AGAIN;
      return;
    }
    const changes = aim.kind === 'routes' ? aim.routes.changes : (this.#mapAt(at)?.changes ?? 0);
    if (changes === this.#seen && !this.#isAstray(at)) return;
    // Without a way to its place it gives up. One that follows routes waits until there is one.
    if (!this.#look() && aim.kind === 'place') this.stop();
  }

  /** Whether it was pushed off its way, or away from where that has led it. */
  #isAstray(at: Readonly<Vec2>): boolean {
    if (!this.moving) return this.#end !== null && distanceTo(at, this.#end) > this.arriveDistance + ASTRAY;
    const [from, to] = [this.#from, this.#path[0]!];
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    const along = Math.min(Math.max(((at.x - from.x) * dx + (at.y - from.y) * dy) / (dx * dx + dy * dy || 1), 0), 1);
    return distanceTo(at, { x: from.x + dx * along, y: from.y + dy * along }) > ASTRAY;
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
    this.#aim = null;
    this.#answer = null;
  }
}

function distanceTo(from: Readonly<Vec2>, to: Readonly<Vec2>): number {
  return Math.hypot(to.x - from.x, to.y - from.y);
}

export function makeAgent(def: AgentDef, owner: NodeState, at: Place, _context: NodeContext): Agent {
  const agent = new Agent(owner, at, def.chase ?? null);
  agent.speed = def.speed ?? 3;
  agent.arriveDistance = def.arriveDistance ?? 0.1;
  return agent;
}
