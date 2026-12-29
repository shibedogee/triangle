/** The dialogs of the list of projects: categories, their colors, and the cropper for pictures. */
import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { chooseFiles } from '../files.ts';
import type { Category, ProjectInfo } from '../project/store.ts';
import { askName, attempt, SolvableError } from '../state.ts';
import { Button } from '../ui/controls.tsx';
import { Modal } from '../ui/overlays.tsx';
import { categories, categorize, changeCategory, setPicture } from './actions.ts';
import { type Crop, cropOf, moved, partOf, RATIO, zoomed, zoomOf, zoomsOf } from './crop.ts';
import { COLORS, freeColor } from './list.ts';
import { toAddress } from './pictures.ts';

const open = signal<ComponentChildren>(null);
const close = (): void => void (open.value = null);
export const LauncherDialogs = () => <>{open.value}</>;

export const Dot = ({ color }: { color: string }) => <span class="dot round" style={`background: ${color}`} />;

// Categories

const NONE = '';
const NEW = '\n';

export const chooseCategory = (infos: readonly ProjectInfo[]): void => void (open.value = <CategoryDialog infos={infos} />);

function CategoryDialog({ infos }: { infos: readonly ProjectInfo[] }) {
  const known = categories.value;
  const own = new Set(infos.map(({ category }) => category?.name ?? NONE));
  const [value, setValue] = useState(known.length === 0 ? NEW : own.size === 1 ? [...own][0]! : null);
  const [name, setName] = useState('');
  const color = freeColor(known);
  const save = (): void => {
    const typed = name.trim();
    // Typing the name of one that is there means that one.
    const category = value === NEW ? (known.find((each) => each.name.toLowerCase() === typed.toLowerCase()) ?? { name: typed, color }) : known.find((each) => each.name === value);
    close();
    void attempt('Could not change the category', () => categorize(infos, category === undefined ? null : { name: category.name, color: category.color }));
  };
  const isReady = value !== null && (value !== NEW || name.trim() !== '');
  const option = (each: string, children: ComponentChildren) => <label class="check option"><input type="radio" name="category" checked={value === each} onChange={() => setValue(each)} />{children}</label>;
  return (
    <Modal title={infos.length === 1 ? `Category of ${infos[0]!.name}` : `Category of ${infos.length} projects`} focus={known.length === 0 ? 'input[type=text]' : 'input:checked, input'} onClose={close} onSubmit={() => { if (isReady) save(); }}
      buttons={<Button kind="primary" type="submit" disabled={!isReady}>Save</Button>}>
      <div role="radiogroup" aria-label="Category" style="display: grid; gap: 2px; max-height: 40vh; overflow: auto">
        {known.map((each) => <div key={each.name}>{option(each.name, <><Dot color={each.color} /><span class="cut">{each.name}</span></>)}</div>)}
        {known.length > 0 && option(NONE, <span class="mut">No category</span>)}
        {option(NEW, <><Dot color={color} /><input type="text" class="field" aria-label="New category" placeholder="New category" value={name} onFocus={() => setValue(NEW)} onInput={(event) => { setName(event.currentTarget.value); setValue(NEW); }} /></>)}
      </div>
    </Modal>
  );
}

export async function renameCategory({ name, color }: Category): Promise<void> {
  const others = categories.peek().filter((each) => each.name !== name);
  const next = await askName(`Rename the category ${name}`, 'Name', name, 'Rename', (text) => (text.trim() === '' ? 'It needs a name' : others.some((each) => each.name.toLowerCase() === text.trim().toLowerCase()) ? 'There is a category with this name already' : null));
  if (next !== null && next !== name) await changeCategory(name, { name: next, color });
}

export const colorCategory = (category: Category): void => void (open.value = <ColorDialog category={category} />);

function ColorDialog({ category }: { category: Category }) {
  const [color, setColor] = useState(category.color);
  const choose = (next: string): void => {
    close();
    void attempt('Could not change the color', () => changeCategory(category.name, { name: category.name, color: next }));
  };
  return (
    <Modal title={`Color of ${category.name}`} focus=".swatch[aria-checked=true], .swatch" onClose={close} onSubmit={() => choose(color)} buttons={<Button kind="primary" type="submit">Save</Button>}>
      <div role="radiogroup" aria-label="Color" style="display: flex; flex-wrap: wrap; gap: 8px; align-items: center">
        {COLORS.map((each) => <button key={each} type="button" role="radio" aria-checked={color === each} aria-label={each} class="swatch" style={`background: ${each}`} onClick={() => setColor(each)} onDblClick={() => choose(each)} />)}
        <label class="check mut">Other <input type="color" class="color" value={color} onInput={(event) => setColor(event.currentTarget.value.toUpperCase())} /></label>
      </div>
    </Modal>
  );
}

// Pictures

/** The size that is kept. A card is at most half as wide, and some screens have two pixels for one. */
const WIDTH = 640;
const HEIGHT = WIDTH / RATIO;

export async function choosePicture(info: ProjectInfo): Promise<void> {
  const [file] = await chooseFiles({ accept: 'image/*', multiple: false });
  if (file === undefined) return;
  const image = new Image();
  image.src = URL.createObjectURL(file);
  const isImage = await image.decode().then(() => image.naturalWidth > 0 && image.naturalHeight > 0, () => false);
  if (!isImage) {
    URL.revokeObjectURL(image.src);
    throw new SolvableError(`${file.name} is no image that this browser can read`, { label: 'Choose another…', run: () => attempt('Could not use the picture', () => choosePicture(info)) });
  }
  open.value = <Cropper info={info} image={image} />;
}

function Cropper({ info, image }: { info: ProjectInfo; image: HTMLImageElement }) {
  const [crop, setCrop] = useState<Crop>(() => cropOf(image.naturalWidth, image.naturalHeight));
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => () => URL.revokeObjectURL(image.src), []);
  const { x, y, width, height } = partOf(crop);
  const percent = (value: number): string => `${value * 100}%`;
  const [least, most] = zoomsOf(crop);
  const save = (): void => {
    const scale = WIDTH / width;
    const made = toAddress(WIDTH, HEIGHT, (context) => {
      context.fillStyle = '#12141a';
      context.fillRect(0, 0, WIDTH, HEIGHT);
      context.drawImage(image, -x * scale, -y * scale, image.naturalWidth * scale, image.naturalHeight * scale);
    });
    void attempt('Could not use the picture', async () => { await setPicture(info, await made); close(); });
  };
  return (
    <Modal title={`Picture of ${info.name}`} width={560} focus=".cropper" onClose={close} onSubmit={save} buttons={<Button kind="primary" type="submit">Use picture</Button>}>
      <div ref={frame} class="cropper" tabIndex={0} role="group" aria-label="Part of the picture that is shown. Drag it, or use the arrow keys, plus and minus"
        onPointerDown={(event) => { event.preventDefault(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId); drag.current = { x: event.clientX, y: event.clientY }; }}
        onPointerMove={(event) => {
          const { current: from } = drag;
          if (from === null) return;
          const pixels = width / frame.current!.clientWidth;
          const [dx, dy] = [(from.x - event.clientX) * pixels, (from.y - event.clientY) * pixels];
          drag.current = { x: event.clientX, y: event.clientY };
          setCrop((now) => moved(now, dx, dy));
        }}
        onLostPointerCapture={() => { drag.current = null; }}
        onWheel={(event) => {
          event.preventDefault();
          const box = frame.current!.getBoundingClientRect();
          const factor = Math.exp(-event.deltaY * (event.deltaMode === 0 ? 0.002 : 0.06));
          setCrop((now) => zoomed(now, factor, (event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height));
        }}
        onKeyDown={(event) => {
          const step = width / 40;
          const way = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Readonly<Record<string, readonly [number, number]>>)[event.key];
          if (way !== undefined) setCrop(moved(crop, ...way));
          else if (event.key === '+' || event.key === '=') setCrop(zoomed(crop, 1.1));
          else if (event.key === '-') setCrop(zoomed(crop, 1 / 1.1));
          else return;
          event.preventDefault();
        }}>
        <img src={image.src} alt="" draggable={false} style={{ left: percent(-x / width), top: percent(-y / height), width: percent(image.naturalWidth / width), height: percent(image.naturalHeight / height) }} />
      </div>
      <div style="display: flex; gap: 6px; align-items: center"><span class="mut">Zoom</span><input type="range" aria-label="Zoom" style="flex: 1" min={Math.log2(least)} max={Math.log2(most)} step="any" value={Math.log2(zoomOf(crop))} onInput={(event) => setCrop(zoomed(crop, 2 ** Number(event.currentTarget.value) / zoomOf(crop)))} />
        <Button small onClick={() => setCrop(cropOf(image.naturalWidth, image.naturalHeight))}>Fill</Button><Button small onClick={() => setCrop(zoomed(crop, 0))}>Whole image</Button></div>
      <span class="mut">Drag the picture to move it. The wheel zooms.</span>
    </Modal>
  );
}
