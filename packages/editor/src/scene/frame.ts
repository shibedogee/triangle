/** What the cameras of a scene show. */
import type { Affine } from 'triangle/editor';
import type { NodeDef } from 'triangle/files';
import type { displayOf } from '../project/aspect.ts';
import { type EditNode, walk } from '../project/nodes.ts';
import type { Box } from './stage.ts';

type Display = ReturnType<typeof displayOf>;

/** What a camera shows, in meters. The second is the place of its node in the world. */
export function cameraBox({ camera }: NodeDef, at: Readonly<Affine>, { width, height, perMeter }: Display): Box {
  const zoom = (camera?.zoom ?? 1) * perMeter;
  const size = { width: width / zoom, height: height / zoom };
  let { tx: x, ty: y } = at;
  const limits = camera?.limits;
  if (limits !== undefined) {
    const inside = (value: number, half: number, from: number, length: number): number =>
      length <= 2 * half ? from + length / 2 : Math.min(Math.max(value, from + half), from + length - half);
    x = inside(x, size.width / 2, limits.x, limits.width);
    y = inside(y, size.height / 2, limits.y, limits.height);
  }
  return { x: x - size.width / 2, y: y - size.height / 2, ...size };
}

/** What the first camera shows, or what is around (0, 0) without one, as in the game. */
export function firstFrame(nodes: readonly EditNode[], display: Display, matrixOf: (id: string) => Readonly<Affine>): Box {
  for (const { node } of walk(nodes)) if (node.def.camera !== undefined) return cameraBox(node.def, matrixOf(node.id), display);
  const [width, height] = [display.width / display.perMeter, display.height / display.perMeter];
  return { x: -width / 2, y: -height / 2, width, height };
}
