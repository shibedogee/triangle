import earcut from 'earcut';
import { type Point, type Rect, toVec2, type Vec2 } from '../math.ts';
import type { BlendMode } from '../render/types.ts';
import type { Affine } from './affine.ts';
import type { DrawList } from './draw-list.ts';
import { fraction, object, optional, type Place } from './files/check.ts';
import type { NodeState } from './node-state.ts';
import type { NodeContext, Visual } from './parts.ts';
import { MeshBuilder, packColor } from './quads.ts';
import { checkBlend } from './sprite.ts';

/** How a shape is filled and outlined. Without a fill only the line is drawn. */
export interface DrawStyle {
  readonly fill?: number;
  /** 0 to 1. Default 1. */
  readonly fillAlpha?: number;
  readonly stroke?: number;
  /** Meters. Default 0.05. */
  readonly lineWidth?: number;
}

export interface DrawingDef {
  readonly alpha?: number;
  readonly blend?: BlendMode;
}

export const checkDrawing = object<DrawingDef>({ alpha: optional(fraction), blend: optional(checkBlend) });

/** Lines and shapes at the node, in meters. They stay until `clear`. */
export class Drawing implements Visual {
  tint = 0xffffff;
  alpha = 1;
  blend: BlendMode = 'normal';
  readonly #mesh = new MeshBuilder(false, true).begin(null);

  /** All shapes as triangles, for the engine. */
  get mesh(): MeshBuilder {
    return this.#mesh;
  }

  /** Around all shapes, in meters from the node, or null if there are none. */
  get bounds(): Rect | null {
    return this.#mesh.bounds;
  }

  clear(): this {
    this.#mesh.begin(null).end();
    this.#mesh.begin(null);
    return this;
  }

  /** A line through these points. */
  line(points: readonly Point[], style: DrawStyle): this {
    this.#stroke(points.map(toVec2), false, { stroke: style.fill ?? 0xffffff, ...style });
    return this.#changed();
  }

  /** `x` and `y` are the top left corner. */
  rect(x: number, y: number, width: number, height: number, style: DrawStyle & { readonly corner?: number }): this {
    const corner = Math.min(Math.max(style.corner ?? 0, 0), width / 2, height / 2);
    if (corner === 0) {
      return this.polygon([[x, y], [x + width, y], [x + width, y + height], [x, y + height]], style);
    }
    const points: Vec2[] = [];
    const quarter = (centerX: number, centerY: number, from: number): void => {
      points.push(...ring(centerX, centerY, corner, from, from + Math.PI / 2));
    };
    quarter(x + width - corner, y + corner, -Math.PI / 2);
    quarter(x + width - corner, y + height - corner, 0);
    quarter(x + corner, y + height - corner, Math.PI / 2);
    quarter(x + corner, y + corner, Math.PI);
    return this.polygon(points, style);
  }

  circle(x: number, y: number, radius: number, style: DrawStyle): this {
    return this.polygon(ring(x, y, radius, 0, 2 * Math.PI).slice(0, -1), style);
  }

  /** Part of a ring, from one angle clockwise to another. */
  arc(x: number, y: number, radius: number, from: number, to: number, style: DrawStyle): this {
    return this.line(ring(x, y, radius, from, to), style);
  }

  /** A closed shape through these points. */
  polygon(points: readonly Point[], style: DrawStyle): this {
    const corners = points.map(toVec2);
    if (style.fill !== undefined || style.stroke === undefined) {
      const mesh = this.#mesh;
      const color = packColor(style.fill ?? 0xffffff, style.fillAlpha ?? 1);
      const triangles = earcut(corners.flatMap(({ x, y }) => [x, y]));
      const first = mesh.reserve(corners.length, triangles.length);
      for (const { x, y } of corners) mesh.vertex(x, y, 0, 0, color);
      for (let i = 0; i < triangles.length; i += 3) {
        mesh.triangle(first + triangles[i]!, first + triangles[i + 1]!, first + triangles[i + 2]!);
      }
    }
    if (style.stroke !== undefined) this.#stroke(corners, true, style);
    return this.#changed();
  }

  #changed(): this {
    this.#mesh.end();
    return this;
  }

  /** A band along the points, with pointed corners, or cut ones where they would stick out far. */
  #stroke(points: readonly Vec2[], closed: boolean, { stroke = 0xffffff, lineWidth = 0.05 }: DrawStyle): void {
    const path = points.filter((point, index) => {
      const next = points[index + 1] ?? (closed ? points[0] : undefined);
      return next === undefined || next === point || point.x !== next.x || point.y !== next.y;
    });
    if (path.length < 2) return;
    const mesh = this.#mesh;
    const color = packColor(stroke, 1);
    const half = lineWidth / 2;
    const count = path.length;
    const direction = (index: number): Vec2 => {
      const from = path[(index + count) % count]!;
      const to = path[(index + 1 + count) % count]!;
      const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
      return { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
    };
    const segments = closed ? count : count - 1;
    for (let i = 0; i < segments; i++) {
      const from = path[i]!;
      const to = path[(i + 1) % count]!;
      const { x: dx, y: dy } = direction(i);
      const first = mesh.reserve(4, 6);
      mesh.vertex(from.x - dy * half, from.y + dx * half, 0, 0, color);
      mesh.vertex(to.x - dy * half, to.y + dx * half, 0, 0, color);
      mesh.vertex(to.x + dy * half, to.y - dx * half, 0, 0, color);
      mesh.vertex(from.x + dy * half, from.y - dx * half, 0, 0, color);
      mesh.triangle(first, first + 1, first + 2);
      mesh.triangle(first, first + 2, first + 3);
      // Fills the gap on the outer side of the corner at the end of this piece.
      if (!closed && i === segments - 1) continue;
      const next = direction(i + 1);
      const turn = dx * next.y - dy * next.x;
      if (Math.abs(turn) < 1e-6) continue;
      const side = turn > 0 ? 1 : -1;
      const ax = to.x + dy * half * side;
      const ay = to.y - dx * half * side;
      const bx = to.x + next.y * half * side;
      const by = to.y - next.x * half * side;
      const start = mesh.reserve(4, 6);
      mesh.vertex(to.x, to.y, 0, 0, color);
      mesh.vertex(ax, ay, 0, 0, color);
      mesh.vertex(bx, by, 0, 0, color);
      mesh.triangle(start, start + 1, start + 2);
      const cos = dx * next.x + dy * next.y;
      if (cos < -0.5) continue;
      // Where the outer edges of both pieces meet.
      const reach = half * Math.tan(Math.acos(Math.min(cos, 1)) / 2);
      mesh.vertex(ax + dx * reach, ay + dy * reach, 0, 0, color);
      mesh.triangle(start + 1, start + 3, start + 2);
    }
  }

  draw(list: DrawList, at: Readonly<Affine>, z: number): void {
    list.mesh(this.#mesh, at, z, this.tint, this.alpha, this.blend);
  }
}

/** Points on a circle, near enough together to look round. */
function ring(x: number, y: number, radius: number, from: number, to: number): Vec2[] {
  const size = Math.min(Math.max(Math.abs(radius), 0.25), 25);
  const steps = Math.max(Math.ceil((Math.abs(to - from) / (2 * Math.PI)) * 24 * Math.sqrt(size * 2)), 2);
  return Array.from({ length: steps + 1 }, (_, index) => {
    const angle = from + ((to - from) * index) / steps;
    return { x: x + Math.cos(angle) * radius, y: y + Math.sin(angle) * radius };
  });
}

export function makeDrawing(def: DrawingDef, _owner: NodeState, _at: Place, _context: NodeContext): Drawing {
  const drawing = new Drawing();
  drawing.alpha = def.alpha ?? 1;
  drawing.blend = def.blend ?? 'normal';
  return drawing;
}
