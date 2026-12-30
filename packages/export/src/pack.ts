/** Makes the pictures and sounds of a game smaller, without a difference that anybody could see. */
import { kindOf, type PackedFile, type SheetFile } from 'triangle/files';
import { pictureSize, type PictureSize } from './picture-size.ts';
import { encodePng, type Pixels } from './png.ts';
import type { GameFiles } from './project.ts';
import type { Steps } from './steps.ts';

type Bytes = Uint8Array<ArrayBuffer>;

/** What only a browser can do, since it takes reading the formats of pictures and sounds. */
export interface PackTools {
  /** The pixels of an image file, exactly as they are in it, or null if they can't be had that way. */
  readPicture(data: Bytes): Promise<Pixels | null>;
  /** Null if it wouldn't look exactly the same. */
  encodeWebp(pixels: Pixels): Promise<Bytes | null>;
  /**
   * The same sound as Ogg Vorbis, and how long it is, since the file may have a bit more. Null if the browser can't read it,
   * or if it has a loss already, which a second one would add to. `always` does those too.
   */
  encodeVorbis(data: Bytes, always?: boolean): Promise<{ readonly file: Bytes; readonly seconds: number } | null>;
}

export interface PackOptions {
  readonly tools: PackTools;
  readonly atlases: boolean;
  readonly webp: boolean;
  readonly vorbis: boolean;
}

/** Larger pictures stay by themselves: a scene that needs one of them shouldn't have to load the others. */
const MOST_IN_ATLAS = 512;
/** Each graphics card can do more, but this many pixels are quick to read. */
const ATLAS_SIZE = 2048;
/** The largest width and height that WebP has. */
const MOST_WEBP = 16_383;

/** Files whose content is in others now, and those others. */
export interface Packed {
  readonly packed: Map<string, PackedFile>;
  readonly files: Map<string, Bytes>;
}

const goesIntoAtlas = (size: PictureSize | null): boolean => size !== null && size.width <= MOST_IN_ATLAS && size.height <= MOST_IN_ATLAS;

type Placed = readonly [path: string, x: number, y: number];

/** Puts boxes into as few larger ones as this simple way does: in rows, the highest first. */
export function placeInAtlases(boxes: ReadonlyMap<string, { readonly width: number; readonly height: number }>, most = ATLAS_SIZE) {
  const sorted = [...boxes].sort(([a, one], [b, other]) => other.height - one.height || other.width - one.width || (a < b ? -1 : 1));
  const area = sorted.reduce((sum, [, { width, height }]) => sum + width * height, 0);
  const widest = Math.max(...sorted.map(([, { width }]) => width), 1);
  const width = Math.min(Math.max(2 ** Math.ceil(Math.log2(Math.sqrt(area))), 2 ** Math.ceil(Math.log2(widest))), most);
  const atlases: { width: number; height: number; readonly places: Placed[]; readonly rows: { readonly y: number; readonly height: number; used: number }[] }[] = [];
  for (const [path, box] of sorted) {
    const fits = atlases.flatMap((atlas) => atlas.rows.filter((row) => width - row.used >= box.width && row.height >= box.height).map((row) => ({ atlas, row })));
    // The row that has the least room left above it.
    let [place] = fits.sort((a, b) => a.row.height - b.row.height);
    if (place === undefined) {
      let atlas = atlases.find((each) => each.height + box.height <= most);
      if (atlas === undefined) atlases.push((atlas = { width: 0, height: 0, places: [], rows: [] }));
      const row = { y: atlas.height, height: box.height, used: 0 };
      atlas.rows.push(row);
      atlas.height += box.height;
      place = { atlas, row };
    }
    const { atlas, row } = place;
    atlas.places.push([path, row.used, row.y]);
    row.used += box.width;
    atlas.width = Math.max(atlas.width, row.used);
  }
  return atlases.map(({ width, height, places }) => ({ width, height, places }));
}

/** Such as `sprites/coin.webp`, unless there is one already. */
function freeName(path: string, ending: string, taken: ReadonlySet<string>): string {
  const plain = path.replace(/\.[^./]+$/, '');
  for (const name of [`${plain}.${ending}`, `${path}.${ending}`]) if (!taken.has(name)) return name;
  for (let count = 2; ; count++) if (!taken.has(`${plain}-${count}.${ending}`)) return `${plain}-${count}.${ending}`;
}

/** Only formats that lose nothing. What was a JPEG would get larger, and what was made smaller by hand stays as it is. */
function isLossless(path: string, data: Bytes): boolean {
  if (/\.webp$/i.test(path)) return new TextDecoder().decode(data.subarray(12, 16)) === 'VP8L';
  return /\.(png|bmp)$/i.test(path);
}

export const isPackable = (path: string): boolean => kindOf(path) === 'texture' && /\.(png|bmp|webp)$/i.test(path);
/** Sounds that aren't compressed, or without a loss. Doing it a second time would only cost quality. */
export const isRawSound = (path: string): boolean => /\.(wav|flac)$/i.test(path);

const count = (number: number, one: string, many = `${one}s`): string => `${number} ${number === 1 ? one : many}`;

/** What the files beside images say about them. */
export interface PictureWishes {
  /** They stay as they are. */
  readonly keep: ReadonlySet<string>;
  /** They don't share an atlas with others. */
  readonly alone: ReadonlySet<string>;
}

export function wishesFor(files: ReadonlyMap<string, Bytes>): PictureWishes {
  const [keep, alone] = [new Set<string>(), new Set<string>()];
  for (const path of files.keys()) {
    const sheet = isPackable(path) ? files.get(path.replace(/\.[^.]+$/, '.sheet')) : undefined;
    if (sheet === undefined) continue;
    try {
      const { encode, atlas } = JSON.parse(new TextDecoder().decode(sheet)) as SheetFile;
      if (encode === false) keep.add(path);
      if (atlas === false) alone.add(path);
    } catch { /* What uses it tells what is wrong with it. */ }
  }
  return { keep, alone };
}

/** Says how far it is, from 0 to 1. Throws if the export was canceled. */
type Tell = (part: number) => Promise<void>;

/** How large the atlases would be, without making them. Pictures that aren't in any are left out. */
export function planAtlases(pictures: ReadonlyMap<string, PictureSize>, { keep, alone }: PictureWishes): readonly PictureSize[] {
  const small = new Map([...pictures].filter(([path, size]) => /\.(png|bmp)$/i.test(path) && !keep.has(path) && !alone.has(path) && goesIntoAtlas(size)));
  return small.size < 2 ? [] : placeInAtlases(small);
}

/** `keep` has files that are needed as they are, and `alone` those that aren't put together with others. Gives a sentence on what it did. */
export async function packPictures(all: ReadonlyMap<string, Bytes>, { keep, alone }: PictureWishes, { tools, atlases, webp }: PackOptions, to: Packed, tell: Tell): Promise<string> {
  const wanted = [...all].filter(([path, data]) => {
    if (keep.has(path) || !isPackable(path) || !isLossless(path, data)) return false;
    return webp || (!alone.has(path) && goesIntoAtlas(pictureSize(data)));
  });
  const taken = new Set(all.keys());
  const pictures = new Map<string, Pixels>();
  let [done, unread] = [0, 0];
  const step = (): Promise<void> => tell(done++ / (wanted.length * 2 + 1));
  const add = (path: string, file: string, data: Bytes, area?: PackedFile['area']): void => {
    to.packed.set(path, { file, ...(area !== undefined && { area }) });
    to.files.set(file, data);
    taken.add(file);
  };

  for (const [path, data] of wanted) {
    await step();
    const pixels = await tools.readPicture(data);
    if (pixels === null) unread += 1;
    if (pixels === null || pixels.width > MOST_WEBP || pixels.height > MOST_WEBP) continue;
    // Without atlases, there is no need to have them all at once.
    if (atlases && !alone.has(path) && goesIntoAtlas(pixels)) pictures.set(path, pixels);
    else if (webp) {
      const small = await tools.encodeWebp(pixels);
      if (small !== null && small.length < data.length) add(path, freeName(path, 'webp', taken), small);
    }
  }

  const made: string[] = [];
  let inAtlas = 0;
  if (pictures.size > 1) {
    for (const { width, height, places } of placeInAtlases(pictures)) {
      if (places.length < 2) continue;
      await step();
      const data = new Uint8Array(width * height * 4);
      for (const [path, x, y] of places) {
        const picture = pictures.get(path)!;
        const stride = picture.width * 4;
        for (let row = 0; row < picture.height; row++) data.set(picture.data.subarray(row * stride, (row + 1) * stride), ((y + row) * width + x) * 4);
      }
      const atlas = { width, height, data };
      const file = webp ? await tools.encodeWebp(atlas) : await encodePng(atlas);
      const before = places.reduce((sum, [path]) => sum + all.get(path)!.length, 0);
      if (file === null || file.length >= before) continue;
      const name = freeName(`atlases/${made.length + 1}`, webp ? 'webp' : 'png', taken);
      for (const [path, x, y] of places) {
        const { width: w, height: h } = pictures.get(path)!;
        add(path, name, file, [x, y, w, h]);
        pictures.delete(path);
      }
      inAtlas += places.length;
      made.push(`${width} × ${height}`);
    }
  }
  // What is left was alone, or an atlas would have been larger.
  if (webp) {
    for (const [path, pixels] of pictures) {
      await step();
      const small = await tools.encodeWebp(pixels);
      if (small !== null && small.length < all.get(path)!.length) add(path, freeName(path, 'webp', taken), small);
    }
  }

  const single = [...to.packed.values()].filter(({ file, area }) => area === undefined && file.endsWith('.webp')).length;
  const parts = [
    ...(made.length === 0 ? [] : [`${count(inAtlas, 'texture')} into ${count(made.length, 'atlas', 'atlases')} (${made.join(', ')})`]),
    ...(single === 0 ? [] : [`${count(single, 'texture')} as WebP`]),
  ];
  const without = unread === 0 ? '' : `. The browser can’t read ${count(unread, 'texture')} exactly, so ${unread === 1 ? 'it stays' : 'they stay'} as before`;
  if (parts.length > 0) return `Pack ${parts.join(', and ')}${without}`;
  return without === '' ? 'Textures stay as they are, since they would not get smaller' : `Textures stay as they are${without}`;
}

/** `names` are those of all files, so that none is used twice. */
export async function packSounds(wanted: ReadonlyMap<string, Bytes>, names: ReadonlySet<string>, { tools }: PackOptions, to: Packed, tell: Tell): Promise<string> {
  const taken = new Set([...names, ...to.files.keys()]);
  let [before, after, made, unread] = [0, 0, 0, 0];
  for (const [index, [path, data]] of [...wanted].entries()) {
    await tell(index / wanted.size);
    const small = await tools.encodeVorbis(data);
    if (small === null) unread += 1;
    if (small === null || small.file.length >= data.length) continue;
    const file = freeName(path, 'ogg', taken);
    to.packed.set(path, { file, seconds: small.seconds });
    to.files.set(file, small.file);
    taken.add(file);
    before += data.length;
    after += small.file.length;
    made += 1;
  }
  const without = unread === 0 ? '' : `. ${count(unread, 'clip')} can’t be encoded and ${unread === 1 ? 'stays' : 'stay'} as before`;
  if (made === 0) return without === '' ? 'Audio clips stay as they are, since they would not get smaller' : `Audio clips stay as they are${without}`;
  return `Encode ${count(made, 'audio clip')} · ${Math.round((1 - after / before) * 100)} % smaller${without}`;
}

/** Writes files that a native game can't read in a format that it can. Gives how many. */
async function convert(paths: readonly string[], all: ReadonlyMap<string, Bytes>, tools: PackTools, to: Packed, tell: Tell): Promise<number> {
  const taken = new Set([...all.keys(), ...to.files.keys()]);
  let made = 0;
  for (const [index, path] of paths.entries()) {
    await tell(index / paths.length);
    const isPicture = kindOf(path) === 'texture';
    const pixels = isPicture ? await tools.readPicture(all.get(path)!) : null;
    const sound = isPicture ? null : await tools.encodeVorbis(all.get(path)!, true);
    const data = pixels !== null ? await encodePng(pixels) : sound?.file;
    if (data === undefined) continue;
    const file = freeName(path, isPicture ? 'png' : 'ogg', taken);
    to.packed.set(path, { file, ...(sound !== null && { seconds: sound.seconds }) });
    to.files.set(file, data);
    taken.add(file);
    made += 1;
  }
  return made;
}

/**
 * Makes the files of a game smaller, as two of the steps. Gives all files that there are then, and what the project has to
 * say about them. `keep` has pictures that something else than the game needs, and `unread` files that have to get another format.
 */
export async function packGame(
  { files: all, wishes, project }: Pick<GameFiles, 'files' | 'wishes' | 'project'>,
  pack: PackOptions | undefined,
  steps: Steps,
  { keep = [], unread = [] }: { readonly keep?: readonly string[]; readonly unread?: readonly string[] } = {},
): Promise<Packed> {
  const files = new Map(all);
  const packed: Packed = { packed: new Map(), files: new Map() };
  if (pack === undefined) return { packed: packed.packed, files };
  const isPicture = (path: string): boolean => kindOf(path) === 'texture';
  const [pictures, sounds] = [unread.filter(isPicture), unread.filter((path) => !isPicture(path))];
  const left = new Map([...files].filter(([path]) => !unread.includes(path)));

  const hasPictures = (pack.atlases || pack.webp) && [...left.keys()].some(isPackable);
  if (hasPictures || pictures.length > 0) {
    await steps.run('textures', async (tell) => {
      const made = await convert(pictures, files, pack.tools, packed, tell);
      const text = hasPictures ? await packPictures(left, { ...wishes, keep: new Set([...wishes.keep, ...keep]) }, pack, packed, tell) : null;
      return [...(text === null ? [] : [text]), ...(made === 0 ? [] : [`Write ${count(made, 'texture')} anew as PNG`])].join(' · ');
    });
  }
  const raw = new Map([...left].filter(([path]) => isRawSound(path) && project.audio.clips[path]?.encode !== false));
  if ((pack.vorbis && raw.size > 0) || sounds.length > 0) {
    await steps.run('audio', async (tell) => {
      const made = await convert(sounds, files, pack.tools, packed, tell);
      const text = pack.vorbis && raw.size > 0 ? await packSounds(raw, new Set(files.keys()), pack, packed, tell) : null;
      return [...(text === null ? [] : [text]), ...(made === 0 ? [] : [`Write ${count(made, 'audio clip')} anew as Ogg Vorbis`])].join(' · ');
    });
  }
  for (const path of packed.packed.keys()) files.delete(path);
  for (const [path, data] of packed.files) files.set(path, data);
  return { packed: packed.packed, files };
}
