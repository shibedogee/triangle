/** What the Assets sheet says about an image: how the game takes it in, how its animation looks, the chosen frame, and who uses it. */
import { batch, signal } from '@preact/signals';
import { useMemo } from 'preact/hooks';
import type { SheetFile } from 'triangle/files';
import { attempt, confirm, project, reimported, workspace } from '../state.ts';
import { showNode } from '../files.ts';
import { formatJson } from '../project/format.ts';
import { usesOfFile } from '../project/file-use.ts';
import { nameOf } from '../project/project.ts';
import { toFile } from '../project/references.ts';
import { type Rect, cellsOf } from '../project/sheet.ts';
import { lettersFile, LETTERS } from '../project/letters.ts';
import { Button, Check, Row, Select, TextField } from '../ui/controls.tsx';
import { Icon, iconOfFile } from '../ui/icon.tsx';
import { openFile } from '../files.ts';
import { Preview, followNames } from './frames.tsx';
import { animationOf, chosenFrames, chosenPictures, fontOf, type ImageType, type OpenSheet, sheetPath, tilesetOf, usualType } from './open-sheet.ts';
import { checkName, cutEvenly, firstGrid, nameOfPicture, namePicture, renamePart, setPartRect } from './slice.tsx';

interface Wishes { readonly type: ImageType; readonly filter: 'nearest' | 'linear'; readonly wrap: 'clamp' | 'repeat'; readonly anchor: readonly [number, number]; readonly atlas: boolean; readonly encode: boolean; readonly letters: string }

/** What is chosen and not applied yet. */
const draft = signal<{ readonly image: string; readonly wishes: Partial<Wishes> }>({ image: '', wishes: {} });

const draftOf = (image: string): Partial<Wishes> => (draft.value.image === image ? draft.value.wishes : {});
/** The file itself, also where the grid of a tileset is worked on. */
const fileOf = (image: string): SheetFile => (project.value!.has(sheetPath(image)) ? project.value!.json<SheetFile>(sheetPath(image)).value.value : { format: 1 });

function savedOf({ image, type }: OpenSheet): Wishes {
  const { filter, wrap = 'clamp', anchor = [0.5, 0.5], atlas = true, encode = true } = fileOf(image);
  return { type, filter: filter ?? project.value!.settings.value.value.rendering?.textureFilter ?? 'nearest', wrap, anchor, atlas, encode, letters: LETTERS };
}
const wishesOf = (tools: OpenSheet): Wishes => ({ ...savedOf(tools), ...draftOf(tools.image) });

/** Where pictures are held, as it is chosen now. */
export const anchorNow = (tools: OpenSheet): readonly [number, number] => wishesOf(tools).anchor;
export const isSmooth = (tools: OpenSheet): boolean => wishesOf(tools).filter === 'linear';

const TYPES: readonly { readonly value: ImageType; readonly label: string }[] = [{ value: 'sheet', label: 'Sprite sheet' }, { value: 'texture', label: 'Single texture' }, { value: 'tileset', label: 'Tileset' }, { value: 'font', label: 'Bitmap font' }];
const PIVOTS = ['Top', 'Center', 'Bottom'].flatMap((row, y) => ['left', 'center', 'right'].map((column, x) => ({ value: `${x / 2},${y / 2}`, label: row === 'Center' && column === 'center' ? 'Center' : `${row} ${column}` })));

export function ImportSettings({ tools }: { tools: OpenSheet }) {
  const { image } = tools;
  const saved = savedOf(tools);
  const wishes = wishesOf(tools);
  const isChanged = Object.keys(draftOf(image)).length > 0;
  const set = (change: Partial<Wishes>): void => {
    const next = { ...draftOf(image), ...change };
    draft.value = { image, wishes: Object.fromEntries(Object.entries(next).filter(([key, value]) => String(value) !== String(saved[key as keyof Wishes]))) };
  };
  const revert = (): void => { draft.value = { image, wishes: {} }; };
  const pivot = wishes.anchor.join(',');
  const makesFont = wishes.type === 'font' && fontOf(image) === null;
  return (
    <>
      <div class="head"><span class="title">Import settings</span></div>
      <div class="import">
        <Row label="Type"><Select label="Asset type" value={wishes.type} options={TYPES} onChange={(type) => set({ type: type as ImageType })} /></Row>
        {makesFont && <Row label="Letters" title={`From the top left on, one in each cell of ${firstGrid(tools).width} × ${firstGrid(tools).height} pixels. The cells are cut as a sprite sheet`}><TextField mono label="Letters in the image" value={wishes.letters} onChange={(letters) => set({ letters })} /></Row>}
        <Row label="Filter"><Select label="Filter" value={wishes.filter} options={[{ value: 'nearest', label: 'Nearest (pixel art)' }, { value: 'linear', label: 'Linear (smooth)' }]} onChange={(filter) => set({ filter: filter as 'nearest' })} /></Row>
        <Row label="Wrap" title="What shaders see beyond the edges, and smooth images that repeat"><Select label="Wrap" value={wishes.wrap} options={[{ value: 'clamp', label: 'Clamp' }, { value: 'repeat', label: 'Repeat' }]} onChange={(wrap) => set({ wrap: wrap as 'clamp' })} /></Row>
        <Row label="Pivot" title="The point of each picture that sits at the node, unless the sprite or the part has its own"><Select label="Pivot" value={pivot} options={PIVOTS.some(({ value }) => value === pivot) ? PIVOTS : [...PIVOTS, { value: pivot, label: `At ${wishes.anchor.join(', ')}` }]} onChange={(value) => set({ anchor: value.split(',').map(Number) as unknown as [number, number] })} /></Row>
        <Row label="Atlas"><Check value={wishes.atlas && wishes.encode} disabled={!wishes.encode} title={wishes.encode ? 'In exports that pack atlases. Images of up to 512 × 512 pixels go into them' : 'A file that stays unchanged is no part of an atlas'} onChange={(atlas) => set({ atlas })}>Pack into shared atlas</Check></Row>
        <Row label="Compression"><Select label="Compression" title="In exports that compress textures" value={wishes.encode ? 'webp' : 'png'} options={[{ value: 'webp', label: 'Lossless WebP' }, { value: 'png', label: `${image.split('.').at(-1)!.toUpperCase().replace('JPEG', 'JPG')}, unchanged` }]} onChange={(value) => set({ encode: value === 'webp' })} /></Row>
        <div class="acts">
          <Button on class="grow" disabled={!isChanged} aria-pressed={undefined} onClick={() => void apply(tools, wishes, revert)}>Apply</Button><Button class="grow" disabled={!isChanged} onClick={revert}>Revert</Button>
        </div>
      </div>
    </>
  );
}

const without = <T extends object, K extends keyof T>(from: T, ...keys: readonly K[]): Omit<T, K> => Object.fromEntries(Object.entries(from).filter(([key]) => !keys.includes(key as K))) as Omit<T, K>;

async function apply(tools: OpenSheet, { type, filter, wrap, anchor, atlas, encode, letters }: Wishes, done: () => void): Promise<void> {
  const { image, picture } = tools;
  const open = project.peek()!;
  const file = fileOf(image);
  const isNewType = type !== tools.type;
  const usual = open.settings.value.peek().rendering?.textureFilter ?? 'nearest';
  const animations = Object.keys(file.animations ?? {});
  const parts = Object.keys(file.slices ?? {}).length;
  if (isNewType && type === 'texture' && (animations.length > 0 || parts > 0)) {
    const all = [animations.length > 0 && `${animations.length} animation${animations.length === 1 ? '' : 's'}`, parts > 0 && `${parts} part${parts === 1 ? '' : 's'}`].filter(Boolean).join(' and ');
    if (!(await confirm(`Make ${nameOf(image)} a single texture?`, `Its ${all} will be gone. Nodes that use them show the whole image.`, 'Make it one', true))) return;
  }
  await attempt('Could not apply the import settings', async () => {
    const base = nameOf(image).replace(/\.\w+$/, '');
    const free = (path: string, ending: string): string => { let name = `${path}.${ending}`; for (let count = 2; open.has(name); count++) name = `${path}_${count}.${ending}`; return name; };
    const grid = firstGrid({ ...tools, sheet: tools.type === 'tileset' ? tools.sheet : file });
    if (isNewType && type === 'tileset' && tilesetOf(image) === null) {
      const path = free(`tiles/${base}`, 'tileset');
      await open.write(path, formatJson({ format: 1, image: toFile(path, image), grid }));
    }
    if (isNewType && type === 'font' && fontOf(image) === null) {
      const path = free(image.replace(/\.\w+$/, ''), 'fnt');
      await open.write(path, lettersFile(nameOf(image), base, letters, cellsOf(grid, picture)));
    }
    const isBare = isNewType && type === 'texture';
    const next: SheetFile = {
      ...without(file, 'type', 'filter', 'wrap', 'anchor', 'atlas', 'encode', ...(isBare ? ['grid', 'slices', 'animations'] as const : [])), format: 1,
      ...(filter !== usual && { filter }), ...(wrap !== 'clamp' && { wrap }), ...((anchor[0] !== 0.5 || anchor[1] !== 0.5) && { anchor }), ...(!atlas && { atlas }), ...(!encode && { encode }),
      ...(isNewType && type === 'sheet' && file.grid === undefined && Object.keys(file.slices ?? {}).length === 0 && { grid }),
    };
    const whole: SheetFile = type === usualType(image, next) ? next : { ...next, type };
    if (!open.has(sheetPath(image))) await open.write(sheetPath(image), formatJson({ format: 1 }));
    batch(() => {
      const write = (): void => open.history.change(open.json<SheetFile>(sheetPath(image)), 'Change import settings', whole);
      if (isBare && animations.length > 0) followNames(image, 'Change import settings', (name) => (animations.includes(name) ? undefined : name), write);
      else write();
      done();
      reimported.value = image;
    });
  });
}

/** For an image that isn't cut: says how it could be. */
export function Guess({ tools }: { tools: OpenSheet }) {
  const { picture, guesses: [grid], type } = tools;
  if (type !== 'texture' || grid === undefined) return <div class="guess"><span class="mut grow">This image is not cut into frames.</span>{type === 'texture' && <Button onClick={() => cutEvenly(tools)}>Slice it…</Button>}</div>;
  const count = cellsOf(grid, picture).length;
  return <div class="guess"><span class="grow"><b>This looks like a sheet of frames.</b> <span class="mut">The lines show how it could be cut: {count} frames of {grid.width} × {grid.height} pixels.</span></span><Button kind="primary" onClick={() => cutEvenly(tools)}>Slice into {count} frames</Button></div>;
}

export function AnimationPreview({ tools }: { tools: OpenSheet }) {
  const own = animationOf(tools);
  if (own === null) return null;
  return <><div class="section">Preview · {own.name}</div><Preview tools={tools} anchor={anchorNow(tools)} smooth={isSmooth(tools)} background={project.value!.settings.value.value.display?.background ?? '#000'} /></>;
}

const rectText = ({ x, y, width, height }: Rect): string => [x, y, width, height].join(', ');

/** Of the image, or else of the animation. */
export function ChosenFrame({ tools }: { tools: OpenSheet }) {
  const own = animationOf(tools);
  const chosen = chosenPictures.value.at(-1) ?? own?.animation.frames[chosenFrames.value.at(-1) ?? -1];
  const rect = chosen === undefined ? null : tools.rectOf(chosen);
  if (chosen === undefined || rect === null) return null;
  const name = nameOfPicture(tools, chosen);
  const isPart = typeof chosen === 'string';
  const setRect = (text: string): void => {
    const [x, y, width, height, more] = text.split(/[\s,;]+/).filter(Boolean).map(Number);
    if (isPart && more === undefined && [x, y, width, height].every(Number.isInteger)) setPartRect(tools, chosen, { x: x!, y: y!, width: width!, height: height! });
  };
  return (
    <>
      <div class="section cut">Selected frame{typeof chosen === 'number' ? ` ${chosen}` : ''}</div>
      <Row label="Rect" title={isPart ? 'From the left and the top, width and height, in pixels' : 'In pixels, as the grid says. Slice it by hand to change single ones'}><TextField mono key={rectText(rect)} label="Frame rect" value={rectText(rect)} disabled={!isPart} onChange={setRect} /></Row>
      <Row label="Name" title="Scripts and sprites can show it by this name"><TextField mono label="Frame name" placeholder="none" value={name ?? ''} onChange={(text) => {
        const next = text.trim();
        if (next === (name ?? '') || checkName(tools, name)(next) !== null) return;
        if (name === null) namePicture(tools, chosen, next); else renamePart(tools, name, next);
      }} /></Row>
    </>
  );
}

export function UsedBy({ path }: { path: string }) {
  const open = project.value!;
  const { value: version } = open.history.version;
  const { value: paths } = open.paths;
  const uses = useMemo(() => usesOfFile(open, path), [open, path, version, paths]);
  return (
    <>
      <div class="section">Used by</div>
      {uses.map((use) => ('id' in use
        ? <div key={`${use.path} ${use.id} ${use.part}`} class="row"><Icon name={use.icon} /><a class="cut" title={`${use.place} in ${use.path}`} onClick={() => batch(() => { showNode(use.path, use.id); workspace.value = 'Scene'; })}>{use.name} › {use.part}</a><span class="mut cut">{nameOf(use.path)}</span></div>
        : <div key={use.path} class="row"><Icon name={iconOfFile(use.path)} /><a class="cut" title={use.path} onClick={() => openFile(use.path)}>{nameOf(use.path)}</a></div>))}
      {uses.length === 0 && <div class="row mut">Nothing names it. Scripts may still put its name together.</div>}
    </>
  );
}
