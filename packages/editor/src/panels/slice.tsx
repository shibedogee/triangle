/** Shows an image with its frames, and cuts it into them: all of the same size, or each on its own. */
import { batch, signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { kindOf, type SheetFile } from 'triangle/files';
import { nameOf } from '../project/project.ts';
import { walk } from '../project/nodes.ts';
import {
  cellsOf, columnsIn, type Edge, edgesAt, findParts, type Grid, gridToParts, isEmpty, neighborsOf, partNames, type Picture, type Rect, rowsIn, type Size, type Slices, withCount, withCutAt, withEdgesAt, withoutGrid, withPartCut,
  withPartRenamed, withPartsMoved, withSameSize, withSlices,
} from '../project/sheet.ts';
import { ask, askName, confirm, project, toast } from '../state.ts';
import { Button, NumberField, useSize } from '../ui/controls.tsx';
import { type MenuEntry, openMenu } from '../ui/overlays.tsx';
import { chosenFrames, chosenPictures, chosenWay, isPlaying, now, animationOf, type Offered, type OpenSheet } from './open-sheet.ts';

// The image

/** In pixels of the image, with fractions. */
interface Point { readonly x: number; readonly y: number }
interface Drag { readonly move: (to: Point, event: PointerEvent) => void; readonly end?: (event: PointerEvent) => void; readonly cancel?: () => void }

interface PictureProps {
  readonly picture: HTMLImageElement;
  readonly label: string;
  /** What lies over the image, in its pixels. */
  readonly children: (scale: number) => ComponentChildren;
  /** `near` is how many pixels of the image are close to the mouse. */
  readonly cursor?: (at: Point, near: number) => string;
  readonly onDown?: (at: Point, event: PointerEvent, near: number) => Drag | null;
  readonly onDouble?: (at: Point) => void;
  readonly onMenu?: (at: Point, event: MouseEvent) => void;
}

const MOST_ZOOM = 32;
/** How large the image is shown. Null is as large as there is room. */
const zoom = signal<number | null>(null);
/** What that comes to. */
const shownZoom = signal(1);

/** An image that can be zoomed, with something drawn over it that the mouse can take hold of. */
function SheetPicture({ picture, label, children, cursor, onDown, onDouble, onMenu }: PictureProps) {
  const { width, height } = picture;
  const [box, setBox] = useState({ width: 0, height: 0 });
  const size = useSize((wide, high) => setBox({ width: wide, height: high }));
  const over = useRef<SVGSVGElement>(null);
  const drag = useRef<{ from: PointerEvent; run: Drag; moved: boolean } | null>(null);
  const room = Math.min((box.width - 34) / width, (box.height - 34) / height);
  const scale = zoom.value ?? (room >= 3 ? Math.min(Math.floor(room), MOST_ZOOM) : room >= 1 ? Math.floor(room * 2) / 2 : Math.max(room, 0.05));
  useEffect(() => { zoom.value = null; }, [picture]);
  useEffect(() => { if (box.width > 0) shownZoom.value = scale; }, [scale, box.width]);
  const near = 6 / scale;
  const at = (event: MouseEvent): Point => { const { left, top } = over.current!.getBoundingClientRect(); return { x: (event.clientX - left) / scale, y: (event.clientY - top) / scale }; };
  const inside = ({ x, y }: Point): Point => ({ x: Math.min(Math.max(x, 0), width), y: Math.min(Math.max(y, 0), height) });
  return (
    <div class="sheet-picture">
      <div ref={size} class="scroll" onWheel={(event) => { if (!event.ctrlKey && !event.metaKey) return; event.preventDefault(); zoom.value = Math.min(Math.max(scale * (event.deltaY < 0 ? 1.25 : 0.8), 0.05), MOST_ZOOM); }}>
        {box.width > 0 && <div class="whole" style={`width: ${width * scale}px; height: ${height * scale}px`}>
          <img src={picture.src} alt="" draggable={false} />
          <svg
            ref={over} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} style={`font-size: ${10 / scale}px`}
            onPointerDown={(event) => {
              if (event.button !== 0 || onDown === undefined) return;
              const run = onDown(inside(at(event)), event, near);
              if (run === null) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              drag.current = { from: event, run, moved: false };
            }}
            onPointerMove={(event) => {
              const { current } = drag;
              if (current === null) { event.currentTarget.style.cursor = cursor?.(at(event), near) ?? 'default'; return; }
              if (!current.moved && Math.hypot(event.clientX - current.from.clientX, event.clientY - current.from.clientY) < 3) return;
              current.moved = true;
              current.run.move(inside(at(event)), event);
            }}
            onPointerUp={(event) => { const { current } = drag; drag.current = null; current?.run.end?.(event); }}
            onPointerCancel={() => { const { current } = drag; drag.current = null; current?.run.cancel?.(); }}
            onDblClick={(event) => onDouble?.(inside(at(event)))}
            onContextMenu={(event) => { event.preventDefault(); onMenu?.(inside(at(event)), event); }}
          >{children(scale)}</svg>
        </div>}
      </div>
    </div>
  );
}

const plain = ({ x, y, width, height }: Rect): Rect => ({ x, y, width, height });
const boxPath = ({ x, y, width, height }: Rect): string => `M${x} ${y}h${width}v${height}h${-width}z`;

/** The cuts of a grid. `isGuess` are those that it doesn't have yet. */
function GridLines({ grid, image, isGuess }: { grid: Grid; image: Size; isGuess: boolean }) {
  const cells = cellsOf(grid, image);
  const path = cells.map(boxPath).join('');
  return (
    <g class={`cuts ${isGuess ? 'guess' : ''}`}>
      <path class="outside" d={`M0 0h${image.width}v${image.height}h${-image.width}z${path}`} />
      <path class="line" d={path} />
    </g>
  );
}

// Choosing frames and taking them to the animation

/** Pictures that are on their way from the image to the frames of the animation, and where the mouse is. */
export const carried = signal<{ readonly pictures: readonly Picture[]; readonly x: number; readonly y: number } | null>(null);
/** What takes them: the frames of the animation say where they would go, and get them then. */
export const taker: { place: ((event: PointerEvent) => number | null) | null; take: ((pictures: readonly Picture[], at: number | null) => void) | null } = { place: null, take: null };

const carry = (pictures: readonly Picture[], event: PointerEvent): boolean => {
  const isOver = pictures.length > 0 && taker.place !== null && taker.place(event) !== null;
  carried.value = { pictures, x: event.clientX, y: event.clientY };
  return isOver;
};
const drop = (event: PointerEvent): void => {
  const { value: hand } = carried;
  const at = taker.place?.(event) ?? null;
  carried.value = null;
  if (hand !== null && at !== null) taker.take!(hand.pictures, at);
};
const add = (pictures: readonly Picture[]): void => { if (pictures.length > 0) taker.take?.(pictures, null); };

const nowChosen = ({ rectOf }: OpenSheet): Picture[] => chosenPictures.value.filter((each) => rectOf(each) !== null);
const chosenNames = (slices: Slices): string[] => chosenPictures.value.filter((each): each is string => typeof each === 'string' && Object.hasOwn(slices, each));

/** Shift takes all from the last one on, and Ctrl one more or less. */
function choosePicture({ pictures }: OpenSheet, picture: Picture, event: { readonly shiftKey: boolean; readonly ctrlKey: boolean; readonly metaKey: boolean }): readonly Picture[] {
  const before = chosenPictures.peek();
  const [from, to] = [pictures.findIndex((each) => each.picture === before[0]), pictures.findIndex((each) => each.picture === picture)];
  if (event.shiftKey && from >= 0 && to >= 0) {
    const row = pictures.slice(Math.min(from, to), Math.max(from, to) + 1).map((each) => each.picture);
    return from <= to ? row : row.reverse();
  }
  if (event.ctrlKey || event.metaKey) return before.includes(picture) ? before.filter((each) => each !== picture) : [...before, picture];
  return [picture];
}

const smallestAt = (list: readonly Offered[], { x, y }: Point): Offered | undefined =>
  list.filter(({ rect }) => x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height).toSorted((a, b) => a.rect.width * a.rect.height - b.rect.width * b.rect.height)[0];

const newPart = signal<Rect | null>(null);
const seal = (): void => project.peek()!.history.seal();

/** The cut near a point: which side it changes, and behind how many pictures it is. */
function cutNear(grid: Grid, image: Size, { x, y }: Point, near: number): { readonly side: 'width' | 'height'; readonly count: number } | null {
  const { spacing = 0, margin = 0 } = grid;
  const find = (side: 'width' | 'height', at: number, most: number) => {
    const step = grid[side] + spacing;
    const number = Math.min(Math.max(Math.round((at - margin + spacing / 2) / step), 1), most);
    return { side, count: number, far: Math.max(Math.abs(at - (margin + number * step - spacing / 2)) - spacing / 2, 0) };
  };
  const [best] = [find('width', x, columnsIn(grid, image)), find('height', y, rowsIn(grid, image))].filter((each) => each.count > 0 && each.far <= near).sort((a, b) => a.far - b.far);
  return best ?? null;
}

const cursorOf = (edges: readonly Edge[]): string => {
  if (edges.length === 1) return ['left', 'right'].includes(edges[0]!.side) ? 'col-resize' : 'row-resize';
  const sides = edges.map(({ side }) => side);
  return sides.includes('left') === sides.includes('top') ? 'nwse-resize' : 'nesw-resize';
};

/** The image with its frames, where each one is held, and what is chosen. */
export function SheetImage({ tools, anchor }: { tools: OpenSheet; anchor: readonly [number, number] }) {
  const { sheet, picture, change, way, guesses, type } = tools;
  const { slices = {} } = sheet;
  const canCut = type === 'sheet' || type === 'tileset';
  const grid = sheet.grid ?? guesses[0];
  const isGuess = sheet.grid === undefined;
  const parts = Object.entries(slices).map(([name, rect]): Offered => ({ picture: name, rect }));
  const cells = way === 'grid' && !isGuess ? cellsOf(grid!, picture).map((rect, number): Offered => ({ picture: number, rect })) : [];
  const under = (at: Point): Picture | undefined => {
    if (way === 'grid') return smallestAt(cells, at)?.picture;
    const own = parts.filter((each) => chosenPictures.peek().includes(each.picture));
    return (smallestAt(own, at) ?? smallestAt(parts, at))?.picture;
  };
  const inAnimation = animationOf(tools)?.animation.frames[isPlaying.value ? -1 : chosenFrames.value.at(-1) ?? -1];
  const chosen = chosenPictures.value.length > 0 || inAnimation === undefined || tools.rectOf(inAnimation) === null ? nowChosen(tools) : [inAnimation];
  const names = chosenNames(slices);

  /** A click chooses the one, and a drag takes all that are chosen along. */
  const hold = (one: Picture, event: PointerEvent, move?: Drag): Drag => {
    const adds = event.shiftKey || event.ctrlKey || event.metaKey;
    const held = adds || !chosenPictures.peek().includes(one) ? choosePicture(tools, one, event) : chosenPictures.peek();
    chosenPictures.value = held;
    let isMoved = false;
    return {
      move: (to, at) => { isMoved = true; const isOver = carry(held, at); if (move !== undefined) { if (isOver) move.cancel!(); else { carried.value = null; move.move(to, at); } } },
      end: (at) => { if (isMoved) { drop(at); move?.end?.(at); } else if (!adds) chosenPictures.value = [one]; },
      cancel: () => { carried.value = null; },
    };
  };

  return (
    <div class="cutting" tabIndex={-1} role="group" aria-label="Frames of the image" onPointerDown={(event) => event.currentTarget.focus({ preventScroll: true })} onKeyDown={(event) => { if (pictureKeys(event, tools)) { event.preventDefault(); event.stopPropagation(); } }}>
      <SheetPicture
        picture={picture} label={way === 'grid' ? 'Cuts of the image' : 'Parts of the image'}
        cursor={(at, near) => {
          if (!canCut) return 'default';
          if (way === 'parts') { const edges = edgesAt(slices, at, near, names.at(-1)); return edges.length > 0 ? cursorOf(edges) : under(at) !== undefined ? 'grab' : 'crosshair'; }
          const cut = grid && cutNear(grid, picture, at, near);
          return cut ? (cut.side === 'width' ? 'col-resize' : 'row-resize') : under(at) !== undefined ? 'grab' : 'default';
        }}
        onDown={(from, event, near) => {
          if (!canCut) return null;
          if (way === 'grid') {
            const cut = grid === undefined || event.shiftKey ? null : cutNear(grid, picture, from, near);
            if (cut !== null) return { move: (to) => change('Drag cuts', { ...sheet, grid: withCutAt(grid!, cut.side, cut.count, cut.side === 'width' ? to.x : to.y) }, 'cuts'), end: seal };
            const one = under(from);
            if (one === undefined) { chosenPictures.value = []; return null; }
            return hold(one, event);
          }
          const edges = event.shiftKey ? [] : edgesAt(slices, from, near, names.at(-1) ?? null);
          if (edges.length > 0) {
            if (!names.includes(edges[0]!.name)) chosenPictures.value = [edges[0]!.name];
            // Parts that touch share the cut, unless Alt parts them.
            const cuts = edges.map((edge) => (event.altKey ? [edge] : [edge, ...neighborsOf(slices, edge)]));
            return { move: (to) => change('Move cut', { ...sheet, slices: cuts.reduce((all, cut) => withEdgesAt(all, cut, cut[0]!.side === 'left' || cut[0]!.side === 'right' ? to.x : to.y, picture), slices as Slices) }, 'cut'), end: seal };
          }
          const name = event.shiftKey && names.length === 0 ? undefined : under(from);
          if (name !== undefined) {
            const by = (x: number, y: number): void => { const moved = chosenNames(slices); if (moved.length > 0) change('Move part', { ...sheet, slices: withPartsMoved(slices, moved, x, y, picture) }, 'part'); };
            return hold(name, event, { move: (to) => by(to.x - from.x, to.y - from.y), end: seal, cancel: () => by(0, 0) });
          }
          chosenPictures.value = [];
          return {
            move: (to) => {
              const [left, right] = [Math.min(from.x, to.x), Math.max(from.x, to.x)].map(Math.round) as [number, number];
              const [top, bottom] = [Math.min(from.y, to.y), Math.max(from.y, to.y)].map(Math.round) as [number, number];
              newPart.value = { x: left, y: top, width: right - left, height: bottom - top };
            },
            end: () => {
              const rect = newPart.peek();
              newPart.value = null;
              if (rect === null || rect.width < 2 || rect.height < 2) return;
              const [added] = partNames(1, Object.keys(slices)) as [string];
              batch(() => { change('Add part', { ...sheet, slices: { ...slices, [added]: rect } }); chosenPictures.value = [added]; });
            },
          };
        }}
        onDouble={(at) => { const one = under(at); if (one !== undefined && type === 'sheet') add([one]); }}
        onMenu={(at, event) => {
          const one = under(at);
          if (one !== undefined && !chosenPictures.peek().includes(one)) chosenPictures.value = [one];
          openMenu({ x: event.clientX, y: event.clientY }, menuOf(tools, one, at));
        }}
      >
        {(scale) => {
          const dot = (rect: Rect, [x, y]: readonly [number, number], key: string) => <circle key={key} class="pivot" cx={rect.x + x * rect.width} cy={rect.y + y * rect.height} r={3.5 / scale} />;
          const isRoomy = grid !== undefined && Math.min(grid.width, grid.height) * scale >= 26;
          return (
            <>
              {way === 'grid' && grid && (canCut || type === 'texture') && <GridLines grid={grid} image={picture} isGuess={isGuess} />}
              {canCut && parts.map(({ picture: name, rect }) => <rect key={name as string} {...plain(rect)} class={`cut-part ${way === 'grid' ? 'faint' : ''}`} data-part={name} />)}
              {chosen.map((each) => { const rect = tools.rectOf(each)!; return <rect key={`chosen ${JSON.stringify(each)}`} {...plain(rect)} class="cut-chosen" />; })}
              {type === 'sheet' && <NowRect tools={tools} />}
              {isRoomy && cells.slice(0, 400).map(({ picture: number, rect }) => <text key={number as number} x={rect.x + 4 / scale} y={rect.y + 11 / scale}>{number as number}</text>)}
              {way === 'parts' && parts.map(({ picture: name, rect }) => rect.width * scale >= 40 && rect.height * scale >= 16 && <text key={`t ${name as string}`} x={rect.x + 4 / scale} y={rect.y + 11 / scale}>{name as string}</text>)}
              {type === 'sheet' && isRoomy && cells.slice(0, 400).map(({ picture: number, rect }) => dot(rect, anchor, `p${number as number}`))}
              {type === 'sheet' && way === 'parts' && parts.map(({ picture: name, rect }) => dot(rect, slices[name as string]!.anchor ?? anchor, `p ${name as string}`))}
              {type === 'texture' && isGuess && dot({ x: 0, y: 0, width: picture.width, height: picture.height }, anchor, 'whole')}
              {newPart.value && <rect {...newPart.value} class="cut-new" />}
            </>
          );
        }}
      </SheetPicture>
    </div>
  );
}

/** Where the frame is that the preview shows, while it plays. */
function NowRect({ tools }: { tools: OpenSheet }) {
  const frames = animationOf(tools)?.animation.frames ?? [];
  const rect = !isPlaying.value || frames.length < 2 ? null : tools.rectOf(frames[now.value % frames.length]!);
  return rect && <rect {...plain(rect)} class="cut-now" />;
}

/** What follows the mouse while frames are taken to the animation. */
export function Carried() {
  const { value: hand } = carried;
  return hand && <div class="carried" style={`left: ${hand.x + 12}px; top: ${hand.y + 8}px`}>{hand.pictures.length === 1 ? '1 frame' : `${hand.pictures.length} frames`}</div>;
}

function removeParts({ sheet, change }: OpenSheet, names: readonly string[]): void {
  if (names.length === 0) return;
  change(names.length === 1 ? 'Remove part' : `Remove ${names.length} parts`, withSlices(sheet, Object.fromEntries(Object.entries(sheet.slices ?? {}).filter(([name]) => !names.includes(name)))));
  chosenPictures.value = [];
}

/** True if the key did something. */
function pictureKeys(event: KeyboardEvent, tools: OpenSheet): boolean {
  const { sheet: { slices = {}, grid }, way, pictures, picture, type } = tools;
  if (type !== 'sheet') return false;
  const { key, shiftKey } = event;
  const chosen = chosenPictures.peek();
  if (event.ctrlKey || event.metaKey) {
    if (key.toLowerCase() !== 'a') return false;
    chosenPictures.value = way === 'grid' ? pictures.map((each) => each.picture) : Object.keys(slices);
    return true;
  }
  if (key === 'Enter') { add(chosen); return true; }
  if (key === 'Escape') { chosenPictures.value = []; return chosen.length > 0; }
  const by = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Readonly<Record<string, readonly [number, number]>>)[key];
  if (way === 'grid') {
    const last = chosen.at(-1);
    if (by === undefined || grid === undefined) return key === 'Delete' || key === 'Backspace';
    const next = (typeof last === 'number' ? last : -1) + by[0] + by[1] * columnsIn(grid, picture);
    if (next >= 0 && next < columnsIn(grid, picture) * rowsIn(grid, picture)) chosenPictures.value = shiftKey ? [...chosen.filter((each) => each !== next), next] : [next];
    return true;
  }
  const names = chosenNames(slices);
  if (key === 'Delete' || key === 'Backspace') removeParts(tools, names);
  else if (by !== undefined && names.length > 0) tools.change('Move part', { ...tools.sheet, slices: withPartsMoved(slices, names, by[0] * (shiftKey ? 8 : 1), by[1] * (shiftKey ? 8 : 1), picture) }, 'part');
  else return false;
  return true;
}

// What cuts it

const sizeText = ({ width, height, spacing = 0, margin = 0 }: Grid): string => `${width} × ${height}${spacing > 0 ? `, gap ${spacing}` : ''}${margin > 0 ? `, edge ${margin}` : ''}`;
const withNoZeros = ({ spacing, margin, ...size }: Grid): Grid => ({ ...size, ...(spacing ? { spacing } : {}), ...(margin ? { margin } : {}) });

const setGrid = ({ sheet, change }: OpenSheet, grid: Grid, key: string | null = null): void => change('Change grid', { ...sheet, grid: withNoZeros(grid) }, key);
export const firstGrid = ({ sheet, guesses, picture }: Pick<OpenSheet, 'sheet' | 'guesses' | 'picture'>): Grid => sheet.grid ?? guesses[0] ?? { width: Math.min(32, picture.width), height: Math.min(32, picture.height) };

/** Scenes and prefabs with sprites that show a picture of the image by its number. */
function numbersUsedIn(image: string): string[] {
  const open = project.peek()!;
  return open.usersOf(image).filter((path) => ['scene', 'prefab'].includes(kindOf(path))).filter((path) => {
    try { return [...walk(open.scene(path).value.peek().nodes)].some(({ node: { def } }) => def.sprite?.texture === image && typeof def.sprite.frame === 'number'); } catch { return false; }
  });
}

const goTo = (tools: OpenSheet, way: OpenSheet['way']): void => batch(() => { chosenWay.value = { image: tools.image, way }; chosenPictures.value = []; });

/** Cuts it into frames of the same size. */
export function cutEvenly(tools: OpenSheet): void {
  batch(() => { goTo(tools, 'grid'); if (tools.sheet.grid === undefined) tools.change('Slice the image', { ...tools.sheet, grid: firstGrid(tools) }); });
}

/** Makes a part of each frame, so that its cuts can be moved without the others. */
function cutByHand(tools: OpenSheet): void {
  const { image, sheet, picture, pixels, change, way } = tools;
  const { slices = {} } = sheet;
  if (way === 'parts' || sheet.grid === undefined || Object.keys(slices).length > 0) return goTo(tools, 'parts');
  const users = numbersUsedIn(image);
  batch(() => { change('Move each cut alone', gridToParts(sheet, picture, users.length > 0, (rect) => !isEmpty(pixels, rect))); goTo(tools, 'parts'); });
  if (users.length > 0) toast('info', 'The even cuts stay too', `${users.map(nameOf).join(', ')} shows frames of this image by their numbers.`);
}

/** By the empty space between them. */
async function cutBySpace(tools: OpenSheet): Promise<void> {
  const { sheet, pixels, change } = tools;
  const old = Object.keys(sheet.slices ?? {}).length;
  const found = findParts(pixels);
  if (found.length === 0) return toast('info', 'No frames found', 'There is no empty space between them. Drag over the image for each one, or start from cuts of the same size.', { label: 'Cut into the same size', run: () => cutEvenly(tools) });
  if (old > 0 && !tools.isFound && !(await confirm('Find frames again?', `The ${old} parts that are there make place for ${found.length} new ones.`, 'Find them'))) return;
  const added = partNames(found.length, []);
  batch(() => { change('Find frames', withSlices(sheet, Object.fromEntries(found.map((rect, index) => [added[index]!, rect])))); goTo(tools, 'parts'); });
}

const ZOOMS = [1, 2, 4, 8, 16];

/** One line above the image: what it is, how it is cut, and how large it is shown. */
export function SliceBar({ tools }: { tools: OpenSheet }) {
  const { image, sheet, picture, type, way, isFound } = tools;
  const isTiles = type === 'tileset';
  const isGrid = way === 'grid' && sheet.grid !== undefined;
  const isParts = way === 'parts';
  const grid = firstGrid(tools);
  const { spacing = 0 } = grid;
  const field = (label: string, wide: number, value: number, min: number, next: (value: number) => Grid) => (
    <span style={`width: ${wide}px`}><NumberField label={label} step={1} whole min={min} value={value} onChange={(to, dragging) => setGrid(tools, next(Math.max(Math.round(to ?? 0), min)), dragging ? label : null)} /></span>
  );
  const hint = isTiles ? 'Tiles all have the same size' : undefined;
  return (
    <div class="tool slicing">
      <b class="cut" title={image}>{nameOf(image)}</b><span class="mono mut">{picture.width} × {picture.height}</span><span class="grow" />
      {type !== 'font' && (
        <>
          <span class="mut">Slice</span>
          <Button on={isGrid} title="All frames have the same size" onClick={() => cutEvenly(tools)}>Grid</Button>
          <Button on={isParts && isFound} disabled={isTiles} title={hint ?? 'Finds the frames by the empty space between them'} onClick={() => void cutBySpace(tools)}>Auto</Button>
          <Button on={isParts && !isFound} disabled={isTiles} title={hint ?? 'Each frame has cuts of its own. Drag over the image for a new one'} onClick={() => cutByHand(tools)}>Manual</Button>
          {isGrid && (
            <>
              <span class="mut">Cell</span>{field('Cell width', 44, grid.width, 1, (width) => ({ ...grid, width }))}{field('Cell height', 44, grid.height, 1, (height) => ({ ...grid, height }))}
              <span class="mut">Gap</span>{field('Gap', 36, spacing, 0, (next) => ({ ...grid, spacing: next }))}
            </>
          )}
        </>
      )}
      <Button class="mono" title="Zoom (Ctrl+wheel)" aria-label="Zoom" onClick={(event) => openMenu(event.currentTarget, [
        { label: 'As large as there is room', checked: zoom.value === null, run: () => { zoom.value = null; } }, null,
        ...ZOOMS.map((each): MenuEntry => ({ label: `${each * 100}%`, checked: zoom.value === each, run: () => { zoom.value = each; } })),
      ])}>{Math.round(shownZoom.value * 100)}%</Button>
    </div>
  );
}

/** What the bar at the bottom says about the cuts, if there is something to know. */
export const leftOver = signal<string | null>(null);
export function tellLeftOver(tools: OpenSheet | null): void {
  leftOver.value = null;
  if (tools === null || tools.sheet.grid === undefined || tools.way !== 'grid') return;
  const { sheet: { grid }, picture } = tools;
  const [columns, rows] = [columnsIn(grid, picture), rowsIn(grid, picture)];
  const { spacing = 0, margin = 0 } = grid;
  const [right, bottom] = [picture.width - 2 * margin + spacing - columns * (grid.width + spacing), picture.height - 2 * margin + spacing - rows * (grid.height + spacing)];
  if (right > 0 || bottom > 0) leftOver.value = `${columns * rows} frames, ${[right > 0 && `${right} px on the right`, bottom > 0 && `${bottom} px at the bottom`].filter(Boolean).join(' and ')} left over`;
}

async function askNumber(title: string, label: string, value: number, min: number, run: (value: number) => void): Promise<void> {
  const answer = await ask({ title, input: { label, value: String(value), check: (text) => (/^\s*\d+\s*$/.test(text) && Number(text) >= min ? null : `A whole number from ${min} on`) }, buttons: [{ label: 'Change', value: 'yes', kind: 'primary' }] });
  if (answer != null) run(Number(answer.value));
}

function menuOf(tools: OpenSheet, one: Picture | undefined, at: Point): MenuEntry[] {
  const { sheet, picture, change, way, guesses, type } = tools;
  const { slices = {} } = sheet;
  const entries: MenuEntry[] = [];
  if (type === 'sheet' && one !== undefined) {
    const many = chosenPictures.peek().length;
    entries.push({ label: many > 1 ? `Add ${many} frames to the animation` : 'Add to the animation', icon: 'add', key: 'Enter', run: () => add(chosenPictures.peek()) }, null);
  }
  if (type === 'font') return entries;
  if (way === 'parts') {
    const names = chosenNames(slices);
    if (typeof one === 'string') {
      const cut = (side: 'x' | 'y') => (): void => change('Cut part', { ...sheet, slices: withPartCut(slices, one, side, Math.round(at[side])) });
      entries.push({ label: 'Cut here into left and right', run: cut('x') }, { label: 'Cut here into top and bottom', run: cut('y') }, null,
        { label: 'Rename…', icon: 'rename', run: () => void askName('Rename part', 'Name, as scripts use it', one, 'Rename', checkName(tools, one)).then((next) => { if (next !== null && next !== one) renamePart(tools, one, next); }) });
    }
    const same = names.length > 1 ? names : Object.keys(slices);
    entries.push({ label: names.length > 1 ? 'Make these the same size' : 'Make all the same size', disabled: same.length < 2, run: () => change('Same size', { ...sheet, slices: withSameSize(slices, same, picture) }) });
    if (names.length > 0) entries.push(null, { label: names.length > 1 ? `Delete ${names.length} parts` : 'Delete', icon: 'delete', key: 'Delete', danger: true, run: () => removeParts(tools, names) });
    return entries;
  }
  const grid = firstGrid(tools);
  const { margin = 0 } = grid;
  if (guesses.length > 0) entries.push({ heading: 'It could be cut into' }, ...guesses.map((each): MenuEntry => ({ label: `${sizeText(each)}, ${columnsIn(each, picture) * rowsIn(each, picture)} frames`, checked: sheet.grid !== undefined && sizeText(sheet.grid) === sizeText(each), run: () => setGrid(tools, each) })), null);
  entries.push(
    { label: 'Number of columns…', run: () => void askNumber('Columns', 'Frames beside each other', columnsIn(grid, picture), 1, (next) => setGrid(tools, withCount(grid, 'width', next, picture))) },
    { label: 'Number of rows…', run: () => void askNumber('Rows', 'Frames below each other', rowsIn(grid, picture), 1, (next) => setGrid(tools, withCount(grid, 'height', next, picture))) },
    { label: 'Space around all frames…', run: () => void askNumber('Space around all frames', 'Pixels at each edge of the image', margin, 0, (next) => setGrid(tools, { ...grid, margin: next })) },
  );
  if (sheet.grid !== undefined && type === 'sheet') entries.push(null, { label: 'Take out the cuts', icon: 'delete', run: () => change('Take out the cuts', withoutGrid(sheet, picture)) });
  return entries;
}

// The names of parts

export const checkName = ({ sheet }: OpenSheet, own: string | null) => (text: string): string | null => (text.trim() === '' ? 'It needs a name' : text.trim() !== own && Object.hasOwn(sheet.slices ?? {}, text.trim()) ? 'There is one with this name' : null);

export function renamePart({ sheet, change }: OpenSheet, from: string, to: string): void {
  batch(() => { change('Rename part', withPartRenamed(sheet, from, to)); chosenPictures.value = chosenPictures.peek().map((each) => (each === from ? to : each)); });
}

/** A picture of the grid gets a name by being a part too. */
export function namePicture({ sheet, change, rectOf }: OpenSheet, picture: Picture, name: string): void {
  change('Name the frame', { ...sheet, slices: { ...sheet.slices, [name]: plain(rectOf(picture)!) } });
}

/** The part with exactly the pixels of a picture. */
export function nameOfPicture({ sheet: { slices = {} }, rectOf }: OpenSheet, picture: Picture): string | null {
  if (typeof picture === 'string') return picture;
  const rect = rectOf(picture);
  return rect === null ? null : (Object.entries(slices).find(([, each]) => each.x === rect.x && each.y === rect.y && each.width === rect.width && each.height === rect.height)?.[0] ?? null);
}

export function setPartRect({ sheet, picture, change }: OpenSheet, name: string, { x, y, width, height }: Rect): void {
  const next = { x: Math.min(Math.max(x, 0), picture.width - 1), y: Math.min(Math.max(y, 0), picture.height - 1) };
  change('Change part', { ...sheet, slices: { ...sheet.slices, [name]: { ...sheet.slices![name]!, ...next, width: Math.min(Math.max(width, 1), picture.width - next.x), height: Math.min(Math.max(height, 1), picture.height - next.y) } } } satisfies SheetFile);
}
