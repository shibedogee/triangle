/** Shapes of pictures and screens, drawn from their numbers. */
import { type AspectRules, pictureOn } from 'triangle/files';
import { SCREENS } from '../project/aspect.ts';
import { view } from '../state.ts';
import { Select } from './controls.tsx';

/** Chooses the screen that the scene is shown and the game is played on. */
export const ScreenPicker = ({ title }: { title: string }) => (
  <span style="width: 158px" title={title}>
    <Select label="Screen" value={view.screen.value} options={[{ value: 'project', label: 'Screen: own shape' }, ...SCREENS.map(({ id, name }) => ({ value: id, label: name }))]} onChange={(value) => { view.screen.value = value; }} />
  </span>
);

/** The outline of a shape, as large as it fits. */
export function Outline({ ratio }: { ratio: number }) {
  const [width, height] = [Math.max(Math.min(46, 30 * ratio), 2), Math.max(Math.min(30, 46 / ratio), 2)];
  return (
    <svg width="50" height="34" viewBox="-25 -17 50 34" aria-hidden="true">
      <rect x={-width / 2} y={-height / 2} width={width} height={height} rx={Math.min(2, width / 2, height / 2)} fill="currentColor" fill-opacity=".14" stroke="currentColor" stroke-width="1.5" />
    </svg>
  );
}

const inMiddle = (width: number, height: number) => ({ x: -width / 2, y: -height / 2, width, height });

/** A small scene as a screen shows it: what is added or lost against the resolution, and black edges. */
export function ScreenDrawing({ rules, ratio, label }: { rules: AspectRules; ratio: number; label: string }) {
  const picture = pictureOn(ratio, rules);
  const whole = Math.max(picture.width, picture.height * ratio);
  const screen = { width: whole, height: whole / ratio };
  const [width, height] = [Math.max(screen.width, rules.width) * 1.04, Math.max(screen.height, rules.height) * 1.04];
  const line = { fill: 'none', 'stroke-width': 1.5, 'vector-effect': 'non-scaling-stroke' } as const;
  const [right, bottom] = [picture.width / 2, picture.height / 2];
  const ground = Math.min(rules.height * 0.24, bottom);
  const size = Math.min(rules.width, rules.height) * 0.16;
  const [most, least] = [Math.min(picture.width, rules.width), Math.min(picture.height, rules.height)];
  return (
    <svg width="150" height="100" viewBox={`${-width / 2} ${-height / 2} ${width} ${height}`} role="img" aria-label={label}>
      <rect {...inMiddle(rules.width, rules.height)} fill="var(--bad)" fill-opacity=".38" />
      <rect {...inMiddle(screen.width, screen.height)} fill="#000" />
      <rect {...inMiddle(picture.width, picture.height)} fill="var(--select)" fill-opacity=".38" />
      <rect {...inMiddle(most, least)} fill="#2c3448" />
      <rect x={-right} y={ground} width={picture.width} height={Math.max(bottom - ground, 0)} fill="#fff" fill-opacity=".16" />
      <path d={`M0 ${ground - size * 1.7} L${size} ${ground} L${-size} ${ground} Z`} fill="var(--accent)" />
      <rect {...inMiddle(rules.width, rules.height)} {...line} stroke="var(--accent)" stroke-dasharray="4 3" />
      <rect {...inMiddle(screen.width, screen.height)} {...line} stroke="var(--text)" />
    </svg>
  );
}
