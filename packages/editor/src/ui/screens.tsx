/** Shapes of pictures and screens, drawn from their numbers. */
import { useId } from 'preact/hooks';
import { type AspectRules, fitPicture, type PictureSize } from 'triangle/files';
import { boxAround, SCREENS } from '../project/aspect.ts';
import { view } from '../state.ts';
import { Select } from './controls.tsx';
import { Icon } from './icon.tsx';

/** Chooses the screen that the scene is shown and the game is played on. As a tool, it is only an icon. */
export const ScreenPicker = ({ title, tool = false }: { title: string; tool?: boolean }) => (
  <span class={tool ? `button bare over ${view.screen.value === 'project' ? '' : 'on'}` : ''} style={tool ? '' : 'width: 158px'} title={title}>
    {tool && <Icon name="screen" />}
    <Select label="Screen" value={view.screen.value} options={[{ value: 'project', label: 'Screen: own shape' }, ...SCREENS.map(({ id, name }) => ({ value: id, label: name }))]} onChange={(value) => { view.screen.value = value; }} />
  </span>
);

interface Box { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
const inMiddle = (width: number, height: number): Box => ({ x: -width / 2, y: -height / 2, width, height });
const line = { fill: 'none', stroke: 'var(--text)', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } as const;

/** The shape of a picture, as large as it fits, with a triangle that stands in it. */
export function ShapePicture({ ratio, isCustom = false }: { ratio: number; isCustom?: boolean }) {
  // Even sizes, so that all lines are on whole pixels.
  const [width, height] = [Math.min(46, 30 * ratio), Math.min(30, 46 / ratio)].map((size) => 2 * Math.round(Math.max(size, 2) / 2)) as [number, number];
  const size = Math.min(width, height) * 0.24;
  const ground = height * 0.24;
  return (
    <svg class="icon" width="50" height="34" viewBox="-25 -17 50 34" aria-hidden="true">
      <rect {...inMiddle(width - 1, height - 1)} rx={Math.min(2.5, (width - 1) / 2, (height - 1) / 2)} stroke="currentColor" stroke-dasharray={isCustom ? '3 3' : undefined} />
      <path d={`M${(1 - width) / 2} ${ground}h${width - 1}`} stroke="currentColor" />
      <path d={`M0 ${ground - size * 1.9}L${size} ${ground - 1}H${-size}z`} fill="var(--accent)" stroke="var(--accent)" />
      {isCustom && <path d={`M${width / 2 - 6.5} ${height / 2 - 2.5}h4v-4`} stroke="var(--accent)" />}
    </svg>
  );
}

/** A small scene that is made for `rules`. `picture` is what the player sees of it, blue where it is more than that. */
function Scene({ rules: { width, height }, picture }: { rules: PictureSize; picture: PictureSize }) {
  const id = useId();
  const unit = Math.min(width, height);
  const ground = height * 0.26;
  const seen = inMiddle(picture.width, picture.height);
  const [right, bottom, side, below] = [picture.width / 2, picture.height / 2, width / 2, height / 2];
  const hill = (x: number, top: number, half: number): string => `M${x * width - half * unit} ${ground}L${x * width} ${top * height} ${x * width + half * unit} ${ground}z`;
  const most = Math.min(right, side);
  const more: readonly Box[] = [
    { x: -right, y: -bottom, width: right - side, height: picture.height }, { x: side, y: -bottom, width: right - side, height: picture.height },
    { x: -most, y: -bottom, width: most * 2, height: bottom - below }, { x: -most, y: below, width: most * 2, height: bottom - below },
  ].filter((box) => box.width > 0.2 && box.height > 0.2);
  return (
    <>
      <clipPath id={id}><rect {...seen} rx="1" /></clipPath>
      <g clip-path={`url(#${id})`}>
        <rect {...seen} fill="#26304a" />
        <path d={hill(-0.34, -0.12, 0.42) + hill(0.3, -0.2, 0.5) + hill(0.75, -0.05, 0.4) + hill(-0.8, -0.16, 0.45)} fill="#33405f" />
        <circle cx={-width * 0.28} cy={-height * 0.26} r={unit * 0.07} fill="var(--text)" />
        <rect x={-right} y={ground} width={picture.width} height={Math.max(bottom - ground, 0)} fill="#46536f" />
        <path d={`M0 ${ground - unit * 0.3}L${unit * 0.17} ${ground - 1}H${-unit * 0.17}z`} fill="var(--accent)" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round" />
        {more.map((box, index) => <rect key={index} {...box} fill="var(--select)" fill-opacity=".34" />)}
      </g>
    </>
  );
}

/** What is around a screen: its frame, and its foot or keyboard. */
function Housing({ kind, width, height }: { kind: string } & PictureSize) {
  const isPhone = kind.startsWith('phone');
  const edge = isPhone || kind === 'old' ? 4 : 2.5;
  const [x, under] = [-width / 2 - edge, height / 2 + edge];
  return (
    <>
      <rect {...inMiddle(width + 2 * edge, height + 2 * edge)} rx={isPhone ? 6 : kind === 'old' ? 5 : 3} {...line} fill="#0b0c10" />
      {kind === 'wide' && <path d={`M0 ${under}v8M-13 ${under + 8}h26`} {...line} />}
      {kind.endsWith('wide') && kind !== 'wide' && <path d={`M0 ${under}v5M-18 ${under + 9}L0 ${under + 5} 18 ${under + 9}`} {...line} />}
      {kind === 'laptop' && <path d={`M${x - 8} ${under + 4}h${width + 2 * edge + 16}l-4 4H${x - 4}z`} {...line} />}
      <rect {...inMiddle(width, height)} fill="#000" />
    </>
  );
}

/** A small scene on a screen: what is added or lost against the resolution, and black edges. `kind` is the `id` of the screen. */
export function ScreenPicture({ rules, pixels, kind, label }: { rules: AspectRules; pixels: PictureSize; kind: string; label: string }) {
  const fitted = fitPicture(pixels, rules);
  const whole = boxAround(pixels, fitted);
  const scale = Math.min(146 / Math.max(whole.width, rules.width), 84 / Math.max(whole.height, rules.height));
  const [made, picture, screen] = [rules, fitted, whole].map(({ width, height }) => ({ width: width * scale, height: height * scale })) as [PictureSize, PictureSize, PictureSize];
  const all = inMiddle(made.width, made.height);
  return (
    <svg width="172" height="118" viewBox="-86 -55 172 118" role="img" aria-label={label}>
      <rect {...all} fill="var(--bad)" fill-opacity=".3" />
      <Housing kind={kind} width={screen.width} height={screen.height} />
      <Scene rules={made} picture={picture} />
      <rect {...all} fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-dasharray="4 3" />
    </svg>
  );
}

/** Pictures for the choices: where the screen is, its size, the size that the game is made for, and the size of what is seen. */
const EXAMPLES = {
  forced: [[-32, 80, 38, 64, 36, 64, 36], [46, 48, 38, 48, 27, 48, 27]],
  adaptive: [[-32, 80, 38, 64, 36, 80, 38], [46, 48, 38, 56, 34, 48, 38]],
  black: [[-8, 128, 38, 64, 36, 88, 38]],
  extend: [[-8, 128, 38, 64, 36, 128, 38]],
} as const;

/** The same scene on a wide and on a tall screen, or on a very wide one. */
export const ChoicePicture = ({ name }: { name: keyof typeof EXAMPLES }) => (
  <svg width="150" height="50" viewBox="-75 -25 150 50" aria-hidden="true">
    {EXAMPLES[name].map(([x, width, height, madeWidth, madeHeight, seenWidth, seenHeight]) => (
      <g key={x} transform={`translate(${x} 0)`}><Housing kind="" width={width} height={height} /><Scene rules={{ width: madeWidth, height: madeHeight }} picture={{ width: seenWidth, height: seenHeight }} /></g>
    ))}
  </svg>
);
