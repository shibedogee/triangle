/** Cuts an image into frames, and puts them together to animations. All of it is in the .sheet file beside the image. */
import { batch, signal } from '@preact/signals';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { pictureInGrid } from 'triangle/editor';
import { type AnimationDef, kindOf, type SheetFile } from 'triangle/files';
import { sheetFor } from '../files.ts';
import { changeNode, freeName, walk } from '../project/nodes.ts';
import { nameOf } from '../project/project.ts';
import { cellsOf, fpsOf, type Grid, isEmpty, type Picture, type Pixels, pixelsOf, type Rect, rowsOf, type Step, stepsOf, suggestGrids, withFps, withSteps } from '../project/sheet.ts';
import { active, askName, attempt, chosenFile, confirm, editDef, editNodes, project, scene, scenePath, toast, workspace } from '../state.ts';
import { Button, Empty, NumberField, Select } from '../ui/controls.tsx';
import { type MenuEntry, openMenu } from '../ui/overlays.tsx';
import { chosenFrames, Events, Frames, frameKeys, isPlaying, now, Preview, showFrame } from './frames.tsx';
import { GridLines, plain, type Point, SheetPicture, SlicePanel, SlicePicture, sliceKeys } from './slice.tsx';

/** What the parts of the animation editor work with. */
export interface OpenSheet {
  readonly image: string;
  readonly sheet: SheetFile;
  readonly picture: HTMLImageElement;
  readonly pixels: Pixels;
  /** Changes with the same key soon after each other are one step of undo. */
  readonly change: (label: string, next: SheetFile, key?: string | null) => void;
  /** Null if the image has no such picture any more. */
  readonly rectOf: (picture: Picture) => Rect | null;
}

const chosenAnimation = signal<string | null>(null);
const isSlicing = signal(false);

/** The image that is worked on: the chosen file, or that of the selected node. */
export function imageNow(): string | null {
  const open = project.value!;
  const file = chosenFile.value;
  const has = (path: string | undefined): path is string => path !== undefined && open.paths.value.includes(path);
  if (file !== null && kindOf(file) === 'texture' && has(file)) return file;
  if (file !== null && kindOf(file) === 'sheet' && has(file)) {
    const base = file.replace(/\.sheet$/, '');
    return open.paths.value.find((path) => kindOf(path) === 'texture' && path.replace(/\.[^.]+$/, '') === base) ?? null;
  }
  const texture = active.value?.def.sprite?.texture;
  return has(texture) ? texture : null;
}

export function AnimationDock() {
  const own = active.value?.def.sprite?.texture;
  const image = own !== undefined && project.value!.paths.value.includes(own) ? own : imageNow();
  return image === null ? <Empty title="No image"><span>Select a sprite, or choose an image in the file browser.</span></Empty> : <SheetEditor key={image} image={image} />;
}

/** Loads an image for canvases. */
export function useImage(path: string | undefined): HTMLImageElement | null {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const url = path === undefined ? null : (project.value?.url(path) ?? null);
  useEffect(() => {
    setImage(null);
    if (url === null) return;
    const next = new Image();
    next.onload = () => setImage(next);
    next.src = url;
    return () => { next.onload = null; };
  }, [url]);
  return image;
}

function readPixels(picture: HTMLImageElement): Pixels {
  const { width, height } = picture;
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(picture, 0, 0);
  return pixelsOf(context.getImageData(0, 0, width, height).data, width, height);
}

export function SheetEditor({ image, tall = false }: { image: string; tall?: boolean }) {
  const picture = useImage(image);
  const pixels = useMemo(() => (picture === null ? null : readPixels(picture)), [picture]);
  if (picture === null || pixels === null) return <Empty title="Reading the image…" />;
  const props = { image, picture, pixels, tall };
  return project.value!.paths.value.includes(image.replace(/\.[^.]+$/, '.sheet')) ? <Editor {...props} /> : <Start {...props} />;
}

interface EditorProps { readonly image: string; readonly picture: HTMLImageElement; readonly pixels: Pixels; readonly tall: boolean }

const timesOf = ({ width, height }: Grid): string => `${width} × ${height}`;

/** For an image without a .sheet file: shows how it could be cut. */
function Start({ image, picture, pixels, tall }: EditorProps) {
  const [grid] = useMemo(() => suggestGrids(pixels), [pixels]);
  const begin = (slicing: boolean, first: Partial<SheetFile> = {}): Promise<unknown> => attempt('Could not make the sheet', async () => {
    const written = sheetFor(image);
    const open = project.peek()!;
    const doc = open.json<SheetFile>(image.replace(/\.[^.]+$/, '.sheet'));
    batch(() => {
      if (Object.keys(first).length > 0) open.history.change(doc, 'Slice the image', { ...doc.value.peek(), ...first });
      isSlicing.value = slicing;
    });
    await written;
  });
  return (
    <div class={`animate ${tall ? 'tall' : ''}`}>
      <SheetPicture picture={picture} label={nameOf(image)}>{() => grid && <GridLines grid={grid} image={picture} isGuess />}</SheetPicture>
      <div class="start">
        <b>{grid ? 'This looks like a sheet of frames' : 'This looks like one picture'}</b>
        <span class="mut">{grid ? `The lines show how it could be cut: ${cellsOf(grid, picture).length} frames of ${timesOf(grid)} pixels.` : 'If there are several frames in it, slice it first. Then put them together to animations.'}</span>
        {grid && <Button kind="primary" onClick={() => void begin(true, { grid })}>Slice into {cellsOf(grid, picture).length} frames</Button>}
        <Button kind={grid ? undefined : 'primary'} onClick={() => void begin(true)}>{grid ? 'Slice it another way…' : 'Slice it…'}</Button>
        <Button flat onClick={() => void begin(false)}>Use all of it as one frame</Button>
      </div>
    </div>
  );
}

/** Of nodes in the open scene that start with an animation, the ones with this image start with another or none. */
function followName(image: string, name: string, next: string | undefined): void {
  const starts = (def: { readonly sprite?: { readonly texture?: string }; readonly animator?: { readonly autoplay?: string; readonly source?: string } }): boolean =>
    def.sprite?.texture === image && def.animator?.autoplay === name && def.animator.source === undefined;
  const label = next === undefined ? 'Change what starts by itself' : 'Rename animation';
  const own = [...walk(scene.peek()?.nodes ?? [])].filter(({ node }) => starts(node.def)).map(({ node }) => node.id);
  if (own.length > 0) {
    editNodes(label, (nodes) => own.reduce((all, id) => changeNode(all, id, (node) => {
      const { autoplay: _old, ...animator } = node.def.animator!;
      return { ...node, def: { ...node.def, animator: next === undefined ? animator : { ...animator, autoplay: next } } };
    }), nodes));
  }
  const open = project.peek()!;
  const others = open.usersOf(image).filter((path) => path !== scenePath.peek() && ['scene', 'prefab'].includes(kindOf(path))).filter((path) => {
    try { return [...walk(open.scene(path).value.peek().nodes)].some(({ node }) => starts(node.def)); } catch { return false; }
  });
  if (others.length > 0) toast('warn', `“${name}” is still in use`, `Nodes in ${others.map(nameOf).join(', ')} start with it. Choose another one there under “Starts with”.`);
}

function Editor({ image, picture, pixels, tall }: EditorProps) {
  const open = project.value!;
  const doc = open.json<SheetFile>(image.replace(/\.[^.]+$/, '.sheet'));
  const sheet = doc.value.value;
  const { animations = {}, slices = {}, grid } = sheet;
  const root = useRef<HTMLDivElement>(null);
  const change = (label: string, next: SheetFile, key: string | null = null): void => open.history.change(doc, label, next, key);
  const rectOf = (frame: Picture): Rect | null => {
    if (typeof frame === 'object') return frame;
    if (typeof frame === 'string') return slices[frame] ?? null;
    if (grid === undefined) return null;
    const rect = pictureInGrid(frame, grid, picture.width);
    return rect.y + rect.height <= picture.height && rect.x + rect.width <= picture.width ? rect : null;
  };
  const tools: OpenSheet = { image, sheet, picture, pixels, change, rectOf };
  const names = Object.keys(animations);
  const name = chosenAnimation.value !== null && Object.hasOwn(animations, chosenAnimation.value) ? chosenAnimation.value : (names[0] ?? null);
  const animation = name === null ? null : animations[name]!;
  const isSliced = grid !== undefined || Object.keys(slices).length > 0;
  const pictures = useMemo(() => picturesOf(sheet, pixels), [grid, slices, pixels]);

  useEffect(() => batch(() => { chosenFrames.value = []; now.value = 0; }), [image, name]);

  const setAnimation = (next: AnimationDef, label = 'Change animation', key: string | null = null): void => change(label, { ...sheet, animations: { ...animations, [name!]: next } }, key);
  const setSteps = (label: string, steps: readonly Step[], chosen: readonly number[], key: string | null = null): void => batch(() => {
    setAnimation(withSteps(animation!, steps), label, key);
    chosenFrames.value = chosen;
    if (chosen.length > 0) showFrame(chosen.at(-1)!);
  });
  const deleteAnimation = (): void => {
    batch(() => {
      followName(image, name!, undefined);
      const { [name!]: _old, ...others } = animations;
      const { animations: _all, ...rest } = sheet;
      change('Delete animation', Object.keys(others).length === 0 ? rest : { ...rest, animations: others });
      chosenFrames.value = [];
    });
    // So that the next key isn't one for the scene.
    root.current?.focus({ preventScroll: true });
  };
  /** An animation has at least one frame. So without the last one, there is none. */
  const deleteOnlyFrame = async (): Promise<void> => {
    if (await confirm(`Delete “${name}”?`, 'This will delete the animation.', 'Delete', true)) deleteAnimation();
  };

  const nameCheck = (own: string | null) => (text: string): string | null => (text.trim() === '' ? 'It needs a name' : text.trim() !== own && Object.hasOwn(animations, text.trim()) ? 'There is one with this name' : null);
  const addAnimation = async (frames: readonly Picture[]): Promise<void> => {
    const wanted = await askName('New animation', 'Name, as scripts play it', freeName(names.length === 0 ? 'idle' : 'walk', names), 'Add', nameCheck(null));
    if (wanted === null) return;
    batch(() => {
      const node = active.peek();
      if (node?.def.sprite?.texture === image && node.def.animator === undefined) editDef(node.id, 'Add Animator', (def) => ({ ...def, animator: { autoplay: wanted } }));
      change('Add animation', { ...sheet, animations: { ...animations, [wanted]: { frames, fps: 10 } } });
      chosenAnimation.value = wanted;
      isPlaying.value = true;
    });
  };
  const whole: Rect = { x: 0, y: 0, width: picture.width, height: picture.height };
  const rows = rowsOf(pictures);
  const newEntries = (): readonly MenuEntry[] => (!isSliced
    ? [{ label: 'With all of the image as one frame', run: () => void addAnimation([whole]) }, { label: 'Slice the image first…', run: () => { isSlicing.value = true; } }]
    : [
      { label: `With all ${pictures.length} frames`, disabled: pictures.length === 0, run: () => void addAnimation(rows.flat().map((each) => each.picture)) },
      ...(rows.length > 1 ? rows.slice(0, 16).map((row, index): MenuEntry => ({ label: `With row ${index + 1} (${row.length} frame${row.length === 1 ? '' : 's'})`, run: () => void addAnimation(row.map((each) => each.picture)) })) : []),
      { label: 'With the first frame only', disabled: pictures.length === 0, run: () => void addAnimation([rows[0]![0]!.picture]) },
    ]);
  /** Puts pictures after the frame that was chosen last, or at the end. */
  const addFrames = (list: readonly Picture[]): void => {
    if (list.length === 0) return;
    if (animation === null) return void addAnimation(list);
    const steps = stepsOf(animation);
    const at = chosenFrames.peek().length === 0 ? steps.length : Math.min(Math.max(...chosenFrames.peek()) + 1, steps.length);
    const length = 1 / fpsOf(animation);
    setSteps(list.length === 1 ? 'Add frame' : `Add ${list.length} frames`, steps.toSpliced(at, 0, ...list.map((each) => ({ picture: each, length, events: [] }))), chosenFrames.peek().length === 0 ? [] : list.map((_, index) => at + index));
  };
  const more = (): readonly MenuEntry[] => [
    { label: 'Rename…', run: () => void askName('Rename animation', 'Name', name!, 'Rename', nameCheck(name)).then((next) => {
      if (next === null || next === name) return;
      batch(() => {
        followName(image, name!, next);
        change('Rename animation', { ...sheet, animations: Object.fromEntries(Object.entries(animations).map(([each, value]) => [each === name ? next : each, value])) });
        chosenAnimation.value = next;
      });
    }) },
    { label: 'Duplicate', run: () => batch(() => { const next = freeName(name!, names); change('Duplicate animation', { ...sheet, animations: { ...animations, [next]: animation! } }); chosenAnimation.value = next; }) },
    { label: `Use all ${pictures.length} frames of the image`, disabled: pictures.length === 0, run: () => { const length = 1 / fpsOf(animation!); setSteps('Use all frames', rows.flat().map((each) => ({ picture: each.picture, length, events: [] })), []); } },
    null, { label: 'Delete', danger: true, run: deleteAnimation },
  ];

  const frames = animation === null ? null : { tools, animation, name: name!, setSteps, onEmpty: () => void deleteOnlyFrame() };
  return (
    <div
      ref={root} class="sheet-editor" role="group" aria-label="Animation editor" tabIndex={-1}
      onKeyDown={(event) => {
        const target = event.target as HTMLElement;
        if (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || (target.tagName === 'BUTTON' && [' ', 'Enter'].includes(event.key))) return;
        const isDone = isSlicing.peek() ? sliceKeys(event, tools) : frames !== null && frameKeys(event, frames);
        // Whoever works here doesn't mean the node in the scene.
        if (!isDone && !['Delete', 'Backspace', ' '].includes(event.key) && !event.key.startsWith('Arrow')) return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <div class="tool" style="border-bottom: 1px solid var(--line)">
        <Button small on={isSlicing.value} title="Cut the image into frames" onClick={() => { isSlicing.value = true; }}>1. Slice</Button>
        <Button small on={!isSlicing.value} title="Put frames together to animations" onClick={() => { isSlicing.value = false; }}>2. Animate</Button>
        <span class="bar" />
        {!isSlicing.value && (
          <>
            {animation !== null && <span style="width: 130px"><Select label="Animation" value={name!} options={names} onChange={(value) => { chosenAnimation.value = value; }} /></span>}
            <Button small kind={animation === null ? 'primary' : undefined} title="New animation" onClick={(event) => openMenu(event.currentTarget, newEntries())}>+ Animation</Button>
            {animation !== null && (
              <>
                <Button small flat title="More about this animation" onClick={(event) => openMenu(event.currentTarget, more())}>⋯</Button>
                <span style="width: 70px"><NumberField label="Speed in frames per second" unit="fps" step={1} min={0.1} value={fpsOf(animation)} onChange={(value, dragging) => setAnimation(withFps(animation, value ?? 10), 'Change speed', dragging ? 'fps' : null)} /></span>
                <span style="width: 96px"><Select label="After the last frame" value={String(animation.loop ?? true)} options={[{ value: 'true', label: 'Starts over' }, { value: 'pingPong', label: 'Goes back' }, { value: 'false', label: 'Stops' }]} onChange={(value) => setAnimation({ ...animation, loop: value === 'pingPong' ? value : value === 'true' }, 'Change loop')} /></span>
              </>
            )}
          </>
        )}
        {isSlicing.value && <span class="mut cut">{nameOf(image)}, {picture.width} × {picture.height} pixels</span>}
        <span class="grow" />
        {!tall && <Button small title="Work on it with more room, in the Assets sheet" onClick={() => batch(() => { chosenFile.value = image; workspace.value = 'Assets'; })}>⤢ Larger</Button>}
      </div>
      <div class={`animate ${tall ? 'tall' : ''}`}>
        {isSlicing.value ? (
          <>
            <SlicePicture tools={tools} />
            <SlicePanel tools={tools} onDone={() => { isSlicing.value = false; }} />
          </>
        ) : (
          <>
            <ChoosePicture tools={tools} pictures={pictures} isSliced={isSliced} used={animation?.frames ?? []} onAdd={addFrames} whole={whole} newEntries={newEntries} />
            {frames === null
              ? <Empty title="No animations"><span>{isSliced ? 'Click a frame on the image, or drag over several, to make one of them.' : 'Slice the image into frames first, then put them together here.'}</span>{isSliced ? <Button kind="primary" onClick={(event) => openMenu(event.currentTarget, newEntries())}>+ Animation</Button> : <Button kind="primary" onClick={() => { isSlicing.value = true; }}>Slice it…</Button>}</Empty>
              : <><div class="scroll frames-side"><Frames {...frames} /><Events animation={animation!} onChange={(events) => { const { events: _old, ...rest } = animation!; setAnimation(events.length === 0 ? rest : { ...rest, events }, 'Change events'); }} /></div><Preview key={name} {...frames} /></>}
          </>
        )}
      </div>
    </div>
  );
}

interface Offered { readonly picture: Picture; readonly rect: Rect }

const shareOf = (one: Rect, other: Rect): number => {
  const [wide, high] = [Math.min(one.x + one.width, other.x + other.width) - Math.max(one.x, other.x), Math.min(one.y + one.height, other.y + other.height) - Math.max(one.y, other.y)];
  const both = Math.max(wide, 0) * Math.max(high, 0);
  return both / (one.width * one.height + other.width * other.height - both);
};

/** What animations can be made of: the parts, and the pictures of the grid that aren't empty or a part too. */
function picturesOf({ grid, slices = {} }: SheetFile, pixels: Pixels): Offered[] {
  const parts = Object.entries(slices).map(([picture, rect]): Offered => ({ picture, rect }));
  if (grid === undefined) return parts;
  const cells = cellsOf(grid, pixels).map((rect, picture): Offered => ({ picture, rect })).filter(({ rect }) => !isEmpty(pixels, rect) && !parts.some((part) => shareOf(part.rect, rect) > 0.5));
  // Parts inside of the frames, as Aseprite has them, are mostly for something else.
  return cells.length > 0 ? cells : parts;
}

/** The image, from which one takes frames. */
function ChoosePicture({ tools, pictures, isSliced, used, onAdd, whole, newEntries }: { tools: OpenSheet; pictures: readonly Offered[]; isSliced: boolean; used: readonly Picture[]; onAdd: (list: readonly Picture[]) => void; whole: Rect; newEntries: () => readonly MenuEntry[] }) {
  const { sheet, picture, rectOf } = tools;
  const [area, setArea] = useState<Rect | null>(null);
  const parts = Object.entries(sheet.slices ?? {}).map(([name, rect]): Offered => ({ picture: name, rect }));
  // The smallest one comes first, which is a part inside of a frame.
  const all = [...pictures, ...parts.filter((part) => !pictures.some((each) => each.picture === part.picture))].toSorted((a, b) => a.rect.width * a.rect.height - b.rect.width * b.rect.height);
  const under = ({ x, y }: Point): Offered | undefined => all.find(({ rect }) => x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height);
  const touched = (rect: Rect): Offered[] => rowsOf(pictures.filter((each) => shareOf(each.rect, rect) > 0)).flat();
  return (
    <SheetPicture
      picture={picture} label="Frames of the image"
      hint={isSliced ? 'Click a frame to add it. Drag over several to add them all.' : undefined}
      cursor={(at) => (isSliced && under(at) !== undefined ? 'copy' : 'default')}
      onDown={(from) => {
        const start = under(from);
        if (!isSliced) return null;
        let now: Rect | null = null;
        return {
          move: (to) => { now = { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y) }; setArea(now); },
          end: () => {
            setArea(null);
            if (now === null) onAdd(start === undefined ? [] : [start.picture]);
            else onAdd(touched(now).map((each) => each.picture));
          },
        };
      }}
      onMenu={(at, event) => {
        const one = under(at);
        openMenu({ x: event.clientX, y: event.clientY }, [
          ...(one === undefined ? [] : [{ label: 'Add this frame', run: () => onAdd([one.picture]) }, null]),
          ...newEntries().map((entry) => entry && { ...entry, label: entry.label.replace(/^With/, 'New animation with') }),
          null, { label: 'Change the slices…', run: () => { isSlicing.value = true; } },
        ]);
      }}
    >
      {(scale) => (
        <>
          {sheet.grid && <GridLines grid={sheet.grid} image={picture} isFaint />}
          {parts.map(({ picture: name, rect }) => <rect key={name as string} {...plain(rect)} class="cut-part" />)}
          {!isSliced && <rect {...whole} class="cut-part" />}
          {used.map((frame, index) => { const rect = rectOf(frame); return rect && <rect key={index} {...plain(rect)} class="cut-used" />; })}
          {(area === null ? [] : touched(area)).map(({ picture: each, rect }) => <rect key={`t${String(each)}`} {...plain(rect)} class="cut-touched" />)}
          <NowRect used={used} rectOf={rectOf} />
          {area && <rect {...area} class="cut-new" stroke-dasharray={`${4 / scale}`} />}
        </>
      )}
    </SheetPicture>
  );
}


/** Where the frame is that the preview shows. */
function NowRect({ used, rectOf }: { used: readonly Picture[]; rectOf: (picture: Picture) => Rect | null }) {
  const rect = used.length === 0 ? null : rectOf(used[now.value % used.length]!);
  return rect && <rect {...plain(rect)} class="cut-now" />;
}
