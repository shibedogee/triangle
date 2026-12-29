/** Textures that cameras draw on while the game runs, such as a small map or the screen of a security camera. */
import type { CameraView, DrawItem, EffectDraw, GroupDraw, Picture, ShaderValue, Texture, TextureView, View } from '../render/types.ts';
import type { Camera } from './camera.ts';
import { boolean, integer, notNegative, object, optional, type Place, text } from './files/check.ts';
import type { NodeDef } from './files/scene-file.ts';

/** A texture for a camera in a scene file. Everything that shows an image can show it, as `camera:` and its name. */
export interface CameraTextureDef {
  /** Without a dot, a slash or a colon. */
  readonly name: string;
  /** Pixels. */
  readonly width: number;
  readonly height: number;
  /** How often it is drawn in a second. 0 is only once. Default as often as the game itself. */
  readonly fps?: number;
  /** Leaves out the background color. Default false. */
  readonly transparent?: boolean;
}

/** Every graphics card can do this. */
export const MOST_LIVE_PIXELS = 4096;
const PREFIX = 'camera:';

const checkFields = object<CameraTextureDef>({
  name: text,
  width: integer(1, MOST_LIVE_PIXELS),
  height: integer(1, MOST_LIVE_PIXELS),
  fps: optional(notNegative),
  transparent: optional(boolean),
});

export function checkCameraTexture(value: unknown, at: Place): void {
  checkFields(value, at);
  const { name } = value as CameraTextureDef;
  if (!/^[^./\\:]+$/.test(name)) at.key('name').fail(`can't be "${name}": it needs a name without ".", "/" and ":"`);
}

/** Whether a name stands for what a camera draws, and not for a file. */
export const isLiveTexture = (name: string): boolean => name.startsWith(PREFIX);
export const liveTextureName = (name: string): string => name.slice(PREFIX.length);

/** The textures of the cameras in these nodes and those below them. */
export function liveTexturesIn(nodes: readonly NodeDef[]): CameraTextureDef[] {
  return nodes.flatMap(({ camera, children = [] }) => [
    ...(camera?.texture === undefined ? [] : [camera.texture]),
    ...liveTexturesIn(children),
  ]);
}

/** A camera that draws on a texture, and how to make what it sees. */
export interface LiveCamera {
  readonly camera: Camera;
  readonly look: () => View;
}

/**
 * What cameras have to draw on their textures before the picture is drawn: only what the picture shows, and
 * only once it is due. `now` is in seconds. A camera whose picture another one shows comes before it. Where
 * they see each other in a circle, one of them shows the last picture, so that this always ends.
 */
export function planTextures(
  cameras: readonly LiveCamera[],
  { views, effects = [], background }: Pick<Picture, 'views' | 'effects' | 'background'>,
  now: number,
): { readonly textures: readonly TextureView[]; readonly drawn: readonly Camera[] } {
  const textures: TextureView[] = [];
  const drawn: Camera[] = [];
  // Of two cameras with the same texture, the later one draws on it, as it would paint over the other one.
  const live = new Map<Texture, LiveCamera>();
  for (const each of cameras) if (each.camera.texture !== null) live.set(each.camera.texture, each);
  if (live.size === 0) return { textures, drawn };

  const reached = new Set<Texture>();
  const visit = (used: ReadonlySet<Texture>): void => {
    for (const target of used) {
      if (reached.has(target)) continue;
      reached.add(target);
      const { camera, look } = live.get(target)!;
      if (!camera.isDue(now)) continue;
      const view = look();
      const inside = new Set<Texture>();
      findIn(view, live, inside);
      visit(inside);
      textures.push({ target, view, seesItself: inside.has(target), background: camera.transparent ? null : background });
      drawn.push(camera);
    }
  };
  const shown = new Set<Texture>();
  for (const view of views) findIn(view, live, shown);
  findInEffects(effects, live, shown);
  visit(shown);
  return { textures, drawn };
}

type Known = Pick<ReadonlyMap<Texture, unknown>, 'has'>;

function findIn({ camera, items, effects = [] }: View, known: Known, found: Set<Texture>): void {
  findInItems(items, camera, known, found);
  findInEffects(effects, known, found);
}

/** Without a camera, all of the items count. */
function findInItems(items: readonly DrawItem[], camera: CameraView | null, known: Known, found: Set<Texture>): void {
  for (const item of items) {
    if ('group' in item) {
      // An effect can carry something into the picture that is beside it.
      const within = item.effects.length === 0 ? camera : null;
      findInItems(item.group, within, known, found);
      findInItems(item.mask ?? [], within, known, found);
      findInEffects(item.effects, known, found);
      continue;
    }
    const textures = 'field' in item ? [item.field.texture] : ['mesh' in item ? item.mesh.texture : item.texture, item.normalMap];
    for (const texture of textures) {
      if (texture != null && known.has(texture) && (camera === null || isSeen(item, camera))) found.add(texture);
    }
  }
}

/** Whether any part of something can be in the picture of a camera. */
function isSeen(item: Exclude<DrawItem, GroupDraw>, { x, y, width, height, rotation }: CameraView): boolean {
  const { a, b, c, d, tx, ty } = item;
  const { minX, minY, maxX, maxY } =
    'field' in item
      ? item.field
      : 'mesh' in item
        ? item.mesh
        : {
            minX: -item.anchorX * item.width,
            minY: -item.anchorY * item.height,
            maxX: (1 - item.anchorX) * item.width,
            maxY: (1 - item.anchorY) * item.height,
          };
  const reach = (one: number, other: number, from: number, to: number, start: number, end: number): readonly [number, number] => [
    Math.min(one * from, one * to) + Math.min(other * start, other * end),
    Math.max(one * from, one * to) + Math.max(other * start, other * end),
  ];
  const [left, right] = reach(a, c, minX, maxX, minY, maxY);
  const [top, bottom] = reach(b, d, minX, maxX, minY, maxY);
  const cos = Math.abs(Math.cos(rotation));
  const sin = Math.abs(Math.sin(rotation));
  const halfWidth = (width * cos + height * sin) / 2;
  const halfHeight = (width * sin + height * cos) / 2;
  return tx + left < x + halfWidth && tx + right > x - halfWidth && ty + top < y + halfHeight && ty + bottom > y - halfHeight;
}

function findInEffects(effects: readonly EffectDraw[], known: Known, found: Set<Texture>): void {
  for (const { enabled, values } of effects) {
    if (!enabled || values === undefined) continue;
    for (const value of values.values()) if (isTexture(value) && known.has(value)) found.add(value);
  }
}

const isTexture = (value: ShaderValue): value is Texture => typeof value === 'object' && 'destroy' in value;

