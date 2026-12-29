/** Cuts an image into frames: all of the same size, or each on its own. */
import { batch, computed, signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useMemo, useRef, useState } from 'preact/hooks';
import { kindOf, type SheetFile } from 'triangle/files';
import { nameOf } from '../project/project.ts';
import { walk } from '../project/nodes.ts';
import {
  cellsOf, columnsIn, type Edge, edgesAt, findParts, type Grid, gridToParts, isEmpty, neighborsOf, partNames, type Rect, rowsIn, type Size, type Slices, suggestGrids, withCount, withCutAt, withEdgesAt, withoutGrid, withPartCut,
  withPartRenamed, withPartsMoved, withSameSize, withSlices,
} from '../project/sheet.ts';
import { askName, confirm, project, toast } from '../state.ts';
import { Button, NumberField, Row, TextField, useSize } from '../ui/controls.tsx';
import { openMenu } from '../ui/overlays.tsx';
import type { OpenSheet } from './animation.tsx';

// The image

/** In pixels of the image, with fractions. */
export interface Point { readonly x: number; readonly y: number }
export interface Drag { readonly move: (to: Point) => void; readonly end?: () => void }

interface PictureProps {
  readonly picture: HTMLImageElement;
  readonly label: string;
  readonly hint?: string | undefined;
  /** What lies over the image, in its pixels. */
  readonly children: (scale: number) => ComponentChildren;
  /** `near` is how many pixels of the image are close to the mouse. */
  readonly cursor?: (at: Point, near: number) => string;
  readonly onDown?: (at: Point, event: PointerEvent, near: number) => Drag | null;
  readonly onMenu?: (at: Point, event: MouseEvent) => void;
}

const MOST_ZOOM = 32;

/** An image that can be zoomed, with something drawn over it that the mouse can take hold of. */
export function SheetPicture({ picture, label, hint, children, cursor, onDown, onMenu }: PictureProps) {
  const { width, height } = picture;
  const [zoom, setZoom] = useState<number | null>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const size = useSize((wide, high) => setBox({ width: wide, height: high }));
  const over = useRef<SVGSVGElement>(null);
  const drag = useRef<{ from: PointerEvent; run: Drag; moved: boolean } | null>(null);
  const room = Math.min((box.width - 34) / width, (box.height - 34) / height);
  const scale = zoom ?? (room >= 3 ? Math.min(Math.floor(room), MOST_ZOOM) : room >= 1 ? Math.floor(room * 2) / 2 : Math.max(room, 0.05));
  const near = 6 / scale;
  const at = (event: MouseEvent): Point => { const { left, top } = over.current!.getBoundingClientRect(); return { x: (event.clientX - left) / scale, y: (event.clientY - top) / scale }; };
  const inside = ({ x, y }: Point): Point => ({ x: Math.min(Math.max(x, 0), width), y: Math.min(Math.max(y, 0), height) });
  const setScale = (next: number): void => setZoom(Math.min(Math.max(next, 0.05), MOST_ZOOM));
  return (
    <div class="sheet-picture">
      <div ref={size} class="scroll" onWheel={(event) => { if (!event.ctrlKey && !event.metaKey) return; event.preventDefault(); setScale(scale * (event.deltaY < 0 ? 1.25 : 0.8)); }}>
        {box.width > 0 && <div class="checkers" style={`width: ${width * scale}px; height: ${height * scale}px`}>
          <img src={picture.src} alt="" draggable={false} />
          <svg
            ref={over} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} style={`font-size: ${11 / scale}px`}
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
              current.run.move(inside(at(event)));
            }}
            onPointerUp={() => { const { current } = drag; drag.current = null; current?.run.end?.(); }}
            onPointerCancel={() => { drag.current = null; }}
            onContextMenu={(event) => { event.preventDefault(); onMenu?.(inside(at(event)), event); }}
          >{children(scale)}</svg>
        </div>}
      </div>
      <div class="under"><span class="mut">{hint}</span><span class="zoom">
        <Button small flat icon="zoom-out" title="Zoom out" onClick={() => setScale(scale / 1.5)} />
        <Button small flat title="As large as there is room" onClick={() => setZoom(null)}>{Math.round(scale * 100)}%</Button>
        <Button small flat icon="zoom-in" title="Zoom in (Ctrl+wheel)" onClick={() => setScale(scale * 1.5)} />
      </span></div>
    </div>
  );
}

export const plain = ({ x, y, width, height }: Rect): Rect => ({ x, y, width, height });
const boxPath = ({ x, y, width, height }: Rect): string => `M${x} ${y}h${width}v${height}h${-width}z`;

/** The cuts of a grid. `isGuess` are those that it doesn't have yet, and faint ones are only there to see the frames. */
export function GridLines({ grid, image, isGuess = false, isFaint = false }: { grid: Grid; image: Size; isGuess?: boolean; isFaint?: boolean }) {
  const cells = cellsOf(grid, image);
  const path = cells.map(boxPath).join('');
  return (
    <g class={`cuts ${isGuess ? 'guess' : ''} ${isFaint ? 'faint' : ''}`}>
      {!isFaint && <path class="outside" d={`M0 0h${image.width}v${image.height}h${-image.width}z${path}`} />}
      {!isFaint && <path class="shadow" d={path} />}
      <path class="line" d={path} />
    </g>
  );
}

// What is worked on

type Tool = 'even' | 'uneven';
const chosenTool = signal<{ readonly image: string; readonly tool: Tool } | null>(null);
const chosenParts = signal<readonly string[]>([]);
const newPart = signal<Rect | null>(null);
const count = computed(() => chosenParts.value.length);

const toolOf = ({ image, sheet: { grid, slices } }: OpenSheet): Tool =>
  (chosenTool.value?.image === image ? chosenTool.value.tool : grid === undefined && slices !== undefined ? 'uneven' : 'even');
const partsIn = (slices: Slices): string[] => chosenParts.value.filter((name) => Object.hasOwn(slices, name));

function removeParts({ sheet, change }: OpenSheet, names: readonly string[]): void {
  if (names.length === 0) return;
  change(names.length === 1 ? 'Remove part' : `Remove ${names.length} parts`, withSlices(sheet, Object.fromEntries(Object.entries(sheet.slices ?? {}).filter(([name]) => !names.includes(name)))));
  chosenParts.value = [];
}

/** True if the key did something. */
export function sliceKeys(event: KeyboardEvent, tools: OpenSheet): boolean {
  if (toolOf(tools) === 'even') return false;
  const { slices = {} } = tools.sheet;
  const names = partsIn(slices);
  if (event.key.toLowerCase() === 'a' && (event.ctrlKey || event.metaKey)) { chosenParts.value = Object.keys(slices); return true; }
  if (names.length === 0 || event.ctrlKey || event.metaKey) return false;
  const far = event.shiftKey ? 8 : 1;
  const by = ({ ArrowLeft: [-far, 0], ArrowRight: [far, 0], ArrowUp: [0, -far], ArrowDown: [0, far] } as Readonly<Record<string, readonly [number, number]>>)[event.key];
  if (event.key === 'Delete' || event.key === 'Backspace') removeParts(tools, names);
  else if (event.key === 'Escape') chosenParts.value = [];
  else if (by !== undefined) tools.change('Move part', { ...tools.sheet, slices: withPartsMoved(slices, names, ...by, tools.picture) }, 'part');
  else return false;
  return true;
}

export function SlicePicture({ tools }: { tools: OpenSheet }) {
  return toolOf(tools) === 'even' ? <EvenPicture tools={tools} /> : <UnevenPicture tools={tools} />;
}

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

function EvenPicture({ tools }: { tools: OpenSheet }) {
  const { sheet, picture, pixels, change } = tools;
  const guess = useMemo(() => suggestGrids(pixels)[0], [pixels]);
  const grid = sheet.grid ?? guess;
  const isGuess = sheet.grid === undefined;
  return (
    <SheetPicture
      picture={picture} label="Cuts of the image"
      hint={grid === undefined ? 'Set the size of a frame on the right.' : isGuess ? 'A guess. Take it over on the right, or drag a line to change it.' : 'Drag a line to change the size of all frames.'}
      cursor={(at, near) => { const cut = grid && cutNear(grid, picture, at, near); return cut ? (cut.side === 'width' ? 'col-resize' : 'row-resize') : 'default'; }}
      onDown={(at, _event, near) => {
        const cut = grid === undefined ? null : cutNear(grid, picture, at, near);
        return cut && { move: (to) => change('Drag cuts', { ...sheet, grid: withCutAt(grid!, cut.side, cut.count, cut.side === 'width' ? to.x : to.y) }, 'cuts'), end: () => project.peek()!.history.seal() };
      }}
    >
      {(scale) => grid && (
        <>
          <GridLines grid={grid} image={picture} isGuess={isGuess} />
          {!isGuess && Math.min(grid.width, grid.height) * scale >= 26 && cellsOf(grid, picture).slice(0, 400).map(({ x, y }, index) => <text key={index} x={x + 4 / scale} y={y + 12 / scale}>{index}</text>)}
        </>
      )}
    </SheetPicture>
  );
}

const cursorOf = (edges: readonly Edge[]): string => {
  if (edges.length === 1) return ['left', 'right'].includes(edges[0]!.side) ? 'col-resize' : 'row-resize';
  const sides = edges.map(({ side }) => side);
  return sides.includes('left') === sides.includes('top') ? 'nwse-resize' : 'nesw-resize';
};

function UnevenPicture({ tools }: { tools: OpenSheet }) {
  const { sheet, picture, change } = tools;
  const { slices = {} } = sheet;
  const chosen = partsIn(slices);
  const under = ({ x, y }: Point): string | undefined => {
    const hits = Object.entries(slices).filter(([, rect]) => x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height);
    return (hits.find(([name]) => chosen.includes(name)) ?? hits.toSorted(([, a], [, b]) => a.width * a.height - b.width * b.height)[0])?.[0];
  };
  const seal = (): void => project.peek()!.history.seal();
  return (
    <SheetPicture
      picture={picture} label="Parts of the image"
      hint={Object.keys(slices).length === 0 ? 'Drag over the image for each frame, or let them be found on the right.' : 'Drag an edge to move that cut. Drag beside the parts, or with Shift, for a new one.'}
      cursor={(at, near) => { const edges = edgesAt(slices, at, near, chosen.at(-1)); return edges.length > 0 ? cursorOf(edges) : under(at) !== undefined ? 'move' : 'crosshair'; }}
      onDown={(from, event, near) => {
        const edges = event.shiftKey ? [] : edgesAt(slices, from, near, chosen.at(-1) ?? null);
        if (edges.length > 0) {
          if (!chosen.includes(edges[0]!.name)) chosenParts.value = [edges[0]!.name];
          // Parts that touch share the cut, unless Alt parts them.
          const cuts = edges.map((edge) => (event.altKey ? [edge] : [edge, ...neighborsOf(slices, edge)]));
          return { move: (to) => change('Move cut', { ...sheet, slices: cuts.reduce((all, cut) => withEdgesAt(all, cut, cut[0]!.side === 'left' || cut[0]!.side === 'right' ? to.x : to.y, picture), slices as Slices) }, 'cut'), end: seal };
        }
        const name = event.shiftKey ? undefined : under(from);
        if (name !== undefined) {
          const adds = event.ctrlKey || event.metaKey;
          const names = adds ? (chosen.includes(name) ? chosen.filter((each) => each !== name) : [...chosen, name]) : chosen.includes(name) ? chosen : [name];
          chosenParts.value = names;
          let isMoved = false;
          return { move: (to) => { isMoved = true; if (names.length > 0) change('Move part', { ...sheet, slices: withPartsMoved(slices, names, to.x - from.x, to.y - from.y, picture) }, 'part'); }, end: () => { seal(); if (!isMoved && !adds) chosenParts.value = [name]; } };
        }
        chosenParts.value = [];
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
            batch(() => { change('Add part', { ...sheet, slices: { ...slices, [added]: rect } }); chosenParts.value = [added]; });
          },
        };
      }}
      onMenu={(at, event) => {
        const name = under(at);
        if (name === undefined) return;
        const names = chosen.includes(name) ? chosen : [name];
        chosenParts.value = names;
        const cut = (side: 'x' | 'y') => (): void => change('Cut part', { ...sheet, slices: withPartCut(slices, name, side, Math.round(at[side])) });
        openMenu({ x: event.clientX, y: event.clientY }, [
          { label: 'Cut here into left and right', run: cut('x') }, { label: 'Cut here into top and bottom', run: cut('y') }, null,
          { label: 'Rename…', run: () => void rename(tools, name) }, { label: 'Make them the same size', disabled: names.length < 2, run: () => change('Same size', { ...sheet, slices: withSameSize(slices, names, picture) }) }, null,
          { label: names.length > 1 ? `Delete ${names.length} parts` : 'Delete', key: 'Delete', danger: true, run: () => removeParts(tools, names) },
        ]);
      }}
    >
      {(scale) => (
        <>
          {Object.entries(slices).map(([name, rect]) => (
            <g key={name}>
              <rect {...plain(rect)} class="cut-shadow" /><rect {...plain(rect)} class={`cut-part ${chosen.includes(name) ? 'selected' : ''}`} data-part={name} />
              {rect.width * scale >= 40 && rect.height * scale >= 16 && <text x={rect.x + 4 / scale} y={rect.y + 12 / scale}>{name}</text>}
            </g>
          ))}
          {newPart.value && <rect {...newPart.value} class="cut-new" />}
        </>
      )}
    </SheetPicture>
  );
}

const checkName = ({ sheet }: OpenSheet, own: string) => (text: string): string | null => (text.trim() === '' ? 'It needs a name' : text.trim() !== own && Object.hasOwn(sheet.slices ?? {}, text.trim()) ? 'There is one with this name' : null);

async function rename(tools: OpenSheet, name: string): Promise<void> {
  const next = await askName('Rename part', 'Name, as scripts use it', name, 'Rename', checkName(tools, name));
  if (next !== null && next !== name) renamePart(tools, name, next);
}

function renamePart({ sheet, change }: OpenSheet, from: string, to: string): void {
  batch(() => { change('Rename part', withPartRenamed(sheet, from, to)); chosenParts.value = chosenParts.peek().map((each) => (each === from ? to : each)); });
}

// The settings beside it

/** Scenes and prefabs with sprites that show a picture of the image by its number. */
function numbersUsedIn(image: string): string[] {
  const open = project.peek()!;
  return open.usersOf(image).filter((path) => ['scene', 'prefab'].includes(kindOf(path))).filter((path) => {
    try { return [...walk(open.scene(path).value.peek().nodes)].some(({ node: { def } }) => def.sprite?.texture === image && typeof def.sprite.frame === 'number'); } catch { return false; }
  });
}

const sizeText = ({ width, height, spacing = 0, margin = 0 }: Grid): string => `${width} × ${height}${spacing > 0 ? `, gap ${spacing}` : ''}${margin > 0 ? `, edge ${margin}` : ''}`;

export function SlicePanel({ tools, onDone }: { tools: OpenSheet; onDone: () => void }) {
  const tool = toolOf(tools);
  const { image, sheet } = tools;
  const has = tool === 'even' ? sheet.grid !== undefined : sheet.slices !== undefined;
  const choose = (next: Tool): void => batch(() => { chosenTool.value = { image, tool: next }; chosenParts.value = []; });
  return (
    <div class="slice-side">
      <div class="scroll">
        <div class="row" style="padding-top: 8px"><Button small on={tool === 'even'} title="All frames have the same size" onClick={() => choose('even')}>Same size</Button><Button small on={tool === 'uneven'} title="Each frame has cuts of its own" onClick={() => choose('uneven')}>Different sizes</Button></div>
        {tool === 'even' ? <EvenSettings tools={tools} onSplit={() => choose('uneven')} /> : <UnevenSettings tools={tools} onEven={() => choose('even')} />}
      </div>
      {has && <div class="row done"><Button kind="primary" style="flex: 1" onClick={onDone}>Go on to animations</Button></div>}
    </div>
  );
}

function EvenSettings({ tools, onSplit }: { tools: OpenSheet; onSplit: () => void }) {
  const { image, sheet, picture, pixels, change } = tools;
  const { grid } = sheet;
  const guesses = useMemo(() => suggestGrids(pixels), [pixels]);
  const shown: Grid = grid ?? guesses[0] ?? { width: Math.min(32, picture.width), height: Math.min(32, picture.height) };
  const set = (next: Grid, key: string | null = null): void => {
    const { spacing, margin, ...size } = next;
    change('Change grid', { ...sheet, grid: { ...size, ...(spacing ? { spacing } : {}), ...(margin ? { margin } : {}) } }, key);
  };
  const [columns, rows] = [columnsIn(shown, picture), rowsIn(shown, picture)];
  const { spacing = 0, margin = 0 } = shown;
  const [right, bottom] = [picture.width - 2 * margin + spacing - columns * (shown.width + spacing), picture.height - 2 * margin + spacing - rows * (shown.height + spacing)];
  const field = (label: string, value: number, onChange: (value: number) => Grid, min: number, unit?: string) => (
    <Row label={label}><NumberField label={`Slice: ${label}`} unit={unit} step={1} min={min} value={value} onChange={(next, dragging) => set(onChange(Math.max(Math.round(next ?? 0), min)), dragging ? `grid ${label}` : null)} /></Row>
  );
  const split = (): void => {
    const users = numbersUsedIn(image);
    batch(() => { change('Move each cut alone', gridToParts(sheet, picture, users.length > 0, (rect) => !isEmpty(pixels, rect))); onSplit(); });
    if (users.length > 0) toast('info', 'The even cuts stay too', `${users.map(nameOf).join(', ')} shows frames of this image by their numbers.`);
  };
  return (
    <>
      {guesses.length > 0 && (
        <>
          <div class="section">{grid === undefined ? 'It could be' : 'Suggestions'}</div>
          <div class="row" style="flex-wrap: wrap; padding: 4px 12px">
            {guesses.map((each, index) => <Button key={index} small kind={grid === undefined && index === 0 ? 'primary' : undefined} on={grid !== undefined && sizeText(grid) === sizeText(each)} title={`${columnsIn(each, picture) * rowsIn(each, picture)} frames of ${sizeText(each)} pixels`} onClick={() => set(each)}>{sizeText(each)}</Button>)}
          </div>
        </>
      )}
      <div class="section">Size of a frame</div>
      {field('Width', shown.width, (width) => ({ ...shown, width }), 1, 'px')}
      {field('Height', shown.height, (height) => ({ ...shown, height }), 1, 'px')}
      {field('Columns', columns, (next) => withCount(shown, 'width', next, picture), 1)}
      {field('Rows', rows, (next) => withCount(shown, 'height', next, picture), 1)}
      {field('Gap', spacing, (next) => ({ ...shown, spacing: next }), 0, 'px')}
      {field('Edge', margin, (next) => ({ ...shown, margin: next }), 0, 'px')}
      {grid === undefined
        ? <div class="row mut">Nothing is cut yet.</div>
        : <div class="row mut" style="flex-wrap: wrap">{columns * rows} frames{(right > 0 || bottom > 0) && `. ${[right > 0 && `${right} px on the right`, bottom > 0 && `${bottom} px at the bottom`].filter(Boolean).join(' and ')} are left over.`}</div>}
      {grid !== undefined && (
        <div class="row" style="flex-wrap: wrap; padding-bottom: 8px">
          <Button small title="Makes a part of each frame, so that you can move its cuts without the others" onClick={split}>Move each cut alone</Button>
          <Button small flat title="Animations keep showing what they do" onClick={() => change('Take out the cuts', withoutGrid(sheet, picture))}>Take out the cuts</Button>
        </div>
      )}
    </>
  );
}

function UnevenSettings({ tools, onEven }: { tools: OpenSheet; onEven: () => void }) {
  const { sheet, picture, pixels, change } = tools;
  const { slices = {} } = sheet;
  const names = Object.keys(slices);
  const chosen = partsIn(slices);
  const [one] = chosen;
  const find = async (): Promise<void> => {
    const found = findParts(pixels);
    if (found.length === 0) return toast('info', 'No frames found', 'There is no empty space between them. Drag over the image for each one, or start from cuts of the same size.', { label: 'Cut into the same size', run: onEven });
    if (names.length > 0 && !(await confirm('Find frames again?', `The ${names.length} parts that are there make place for ${found.length} new ones.`, 'Find them'))) return;
    const added = partNames(found.length, []);
    batch(() => { change('Find frames', withSlices(sheet, Object.fromEntries(found.map((rect, index) => [added[index]!, rect])))); chosenParts.value = []; });
  };
  const same = chosen.length > 1 ? chosen : names;
  const setRect = (key: keyof Rect) => (value: number | null, dragging: boolean): void => {
    const next = { ...slices[one!]!, [key]: Math.round(value ?? 0) };
    next.x = Math.min(Math.max(next.x, 0), picture.width - 1);
    next.y = Math.min(Math.max(next.y, 0), picture.height - 1);
    next.width = Math.min(Math.max(next.width, 1), picture.width - next.x);
    next.height = Math.min(Math.max(next.height, 1), picture.height - next.y);
    change('Change part', { ...sheet, slices: { ...slices, [one!]: next } } satisfies SheetFile, dragging ? `part ${key}` : null);
  };
  return (
    <>
      <div class="row" style="flex-wrap: wrap; padding: 6px 12px">
        <Button small icon="search" kind={names.length === 0 ? 'primary' : undefined} title="By the empty space between them" onClick={() => void find()}>Find the frames</Button>
        <Button small disabled={same.length < 2} title="Gives them the size of the largest, from where they stand, so that an animation doesn’t jump" onClick={() => change('Same size', { ...sheet, slices: withSameSize(slices, same, picture) })}>{chosen.length > 1 ? 'Even out these' : 'Even out all'}</Button>
      </div>
      {count.value === 1 && one !== undefined && (
        <>
          <div class="section">{one}</div>
          <Row label="From"><NumberField label="Left" unit="px" step={1} min={0} value={slices[one]!.x} onChange={setRect('x')} /><NumberField label="Top" unit="px" step={1} min={0} value={slices[one]!.y} onChange={setRect('y')} /></Row>
          <Row label="Size"><NumberField label="Width of the part" unit="px" step={1} min={1} value={slices[one]!.width} onChange={setRect('width')} /><NumberField label="Height of the part" unit="px" step={1} min={1} value={slices[one]!.height} onChange={setRect('height')} /></Row>
        </>
      )}
      <div class="section"><span class="grow">Parts</span><span class="mut">{names.length}</span></div>
      {names.map((name) => (
        <div key={name} class={`row part ${chosen.includes(name) ? 'selected' : ''}`} onPointerDown={(event) => { if (!(event.target instanceof HTMLButtonElement)) chosenParts.value = event.ctrlKey || event.metaKey ? (chosen.includes(name) ? chosen.filter((each) => each !== name) : [...chosen, name]) : [name]; }}>
          <TextField label={`Name of ${name}`} value={name} onChange={(next) => { if (checkName(tools, name)(next) === null) renamePart(tools, name, next.trim()); }} />
          <span class="mono mut small">{slices[name]!.width}×{slices[name]!.height}</span>
          <Button small flat icon="close" title={`Delete ${name}`} onClick={() => removeParts(tools, [name])} />
        </div>
      ))}
      {names.length === 0 && <div class="row mut">None yet.</div>}
    </>
  );
}
