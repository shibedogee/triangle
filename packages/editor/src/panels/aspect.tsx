/** The part of the project settings about the shape of the picture. */
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { alwaysShown, MOST_CROP, type PictureSize, type ProjectFile } from 'triangle/files';
import { aboutScreen, customRatio, isShape, LARGEST, resized, resolutionFor, rulesOf, SCREENS, SHAPES, SMALLEST } from '../project/aspect.ts';
import { withKey } from '../project/nodes.ts';
import { Line, NumberField } from '../ui/controls.tsx';
import { ChoicePicture, ScreenPicture, ShapePicture } from '../ui/screens.tsx';

type Display = NonNullable<ProjectFile['display']>;
interface Props {
  readonly file: ProjectFile;
  /** `key` joins changes to one step for undo. */
  readonly onChange: (display: Display, key?: string | null) => void;
}

const chosen = 'border-color: var(--accent); background: var(--accent-wash)';

function Choices<T extends 'forced' | 'adaptive' | 'black' | 'extend'>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string, string])[]; onChange: (value: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} class="cards" style="max-width: 620px">
      {options.map(([id, title, about]) => <button key={id} type="button" role="radio" aria-checked={value === id} class="card" style={`text-align: left; padding: 12px 14px; cursor: pointer; display: grid; gap: 8px; align-content: start; ${value === id ? chosen : ''}`} onClick={() => onChange(id)}><ChoicePicture name={id} /><span><b>{title}</b><br /><span class="mut">{about}</span></span></button>)}
    </div>
  );
}

const Tile = ({ isOn, ratio, isCustom, onClick, children }: { isOn: boolean; ratio: number; isCustom?: boolean; onClick: () => void; children: ComponentChildren }) => (
  <button type="button" role="radio" aria-checked={isOn} class="card" style={`width: 74px; padding: 8px 0 6px; cursor: pointer; display: grid; justify-items: center; gap: 4px; ${isOn ? `${chosen}; color: var(--accent)` : ''}`} onClick={onClick}><ShapePicture ratio={ratio} isCustom={isCustom} /><span>{children}</span></button>
);

export function AspectSettings({ file, onChange }: Props) {
  const rules = rulesOf(file);
  const { width, height, aspect, cropLimit, beyondLimit } = rules;
  /** Whether "Custom" was chosen, and the numbers as they were typed. */
  const [custom, setCustom] = useState<readonly [number, number] | 'chosen' | null>(null);
  const preset = custom === null ? SHAPES.find(({ ratio }) => isShape(rules, ratio)) : undefined;
  const typed = Array.isArray(custom) && isShape(rules, custom[0] / custom[1]) ? (custom as readonly [number, number]) : customRatio(rules);
  const ratio = preset?.ratio ?? typed[0] / typed[1];
  const change = (changes: Partial<Display>, key: string | null = null): void =>
    onChange(Object.entries(changes).reduce((all, [name, value]) => withKey(all, name, value), file.display ?? {}), key);
  const setSize = ({ width, height }: PictureSize, key: string | null = null): void => change({ width, height }, key);
  const setRatio = (next: readonly [number, number]): void => {
    setCustom(next);
    setSize(resolutionFor(next[0] / next[1], rules), 'ratio');
  };
  const sure = alwaysShown(rules);
  const percent = Math.round(cropLimit * 1000) / 10;
  return (
    <>
      <Line label="Aspect ratio" wide><Choices label="Aspect ratio" value={aspect} onChange={(value) => change({ aspect: value === 'forced' ? undefined : value } as Partial<Display>)} options={[
        ['forced', 'Forced', 'The same shape on every screen, with black edges where the screen has another one.'],
        ['adaptive', 'Adaptive', 'Fills the screen and shows about the same amount of the world on each. Wider screens see more at the sides and a little less above and below.'],
      ]} /></Line>
      <Line label={aspect === 'forced' ? 'Shape' : 'Made for'} wide>
        <div role="radiogroup" aria-label="Shape" style="display: flex; flex-wrap: wrap; gap: 8px">
          {SHAPES.map((shape) => <Tile key={shape.name} isOn={shape === preset} ratio={shape.ratio} onClick={() => { setCustom(null); setSize(resolutionFor(shape.ratio, rules)); }}>{shape.name}</Tile>)}
          <Tile isOn={preset === undefined} ratio={ratio} isCustom onClick={() => setCustom('chosen')}>Custom</Tile>
        </div>
      </Line>
      {preset === undefined && <Line label="Custom shape"><NumberField label="Ratio, width" step={0.1} min={0.05} max={LARGEST} value={typed[0]} onChange={(value) => { if (value !== null) setRatio([value, typed[1]]); }} /><span class="mut">to</span><NumberField label="Ratio, height" step={0.1} min={0.05} max={LARGEST} value={typed[1]} onChange={(value) => { if (value !== null) setRatio([typed[0], value]); }} /></Line>}
      <Line label="Resolution of the game" about="Both keep the shape. Sizes and places of the user interface count in these pixels."><NumberField label="Width" unit="px" step={16} min={SMALLEST} max={LARGEST} value={width} onChange={(value) => setSize(resized('width', value ?? 1280, ratio), 'width')} /><NumberField label="Height" unit="px" step={16} min={SMALLEST} max={LARGEST} value={height} onChange={(value) => setSize(resized('height', value ?? 720, ratio), 'height')} /></Line>
      {aspect === 'adaptive' && (
        <>
          <Line label="Crop limit" about={`How much each edge may lose. ${Math.floor(sure.width)} × ${Math.floor(sure.height)} px in the middle are on every screen.`}>
            <input type="range" class="grow" aria-label="Crop limit, slider" min={0} max={MOST_CROP * 100} step={0.5} value={percent} onInput={(event) => change({ cropLimit: Number(event.currentTarget.value) / 100 }, 'crop')} />
            <span style="width: 80px"><NumberField label="Crop limit" unit="%" step={0.5} min={0} max={MOST_CROP * 100} value={percent} onChange={(value) => change({ cropLimit: value === null ? undefined : Math.round(value * 10) / 1000 } as Partial<Display>, 'crop')} /></span>
          </Line>
          <Line label="Past the limit" wide>
            <Choices label="Past the limit" value={beyondLimit} onChange={(value) => change({ beyondLimit: value === 'black' ? undefined : value } as Partial<Display>)} options={[
              ['black', 'Black edges', 'Hide where the scene ends.'],
              ['extend', 'Extend', 'Goes on to show more of the world. The scene has to be large enough.'],
            ]} />
          </Line>
        </>
      )}
      <Line label="On other screens" wide about={`${aspect === 'forced' ? 'The dashed line is the picture of the game.' : 'The dashed line is what the game is made for. Blue is more of the world, and red is lost.'}${rules.wholeScale ? ' Each pixel of the game is this many pixels of the screen.' : ''}`}>
        <div style="display: flex; flex-wrap: wrap; gap: 14px 12px">
          {SCREENS.map((screen) => { const about = aboutScreen(file, screen); return <div key={screen.id} title={`${screen.width} × ${screen.height} px`} style="width: 172px; display: grid; justify-items: center; gap: 3px; align-content: start; text-align: center"><ScreenPicture rules={rules} pixels={screen} kind={screen.id} label={`${screen.name}: ${about}`} /><span>{screen.name}</span><span class="mut">{about}</span></div>; })}
        </div>
      </Line>
    </>
  );
}
